import { test } from "node:test";
import assert from "node:assert/strict";
import nacl from "tweetnacl";
import { PublicKey } from "@solana/web3.js";
import { signPrice, decodePriceMessage } from "@tokay/arena-client";
import { MemoryBacktestStore, type Point, type PriceSeries } from "@tokay/backtest";
import {
  ROSTER, AgentState, parseDecision, buildPrompt, runAgentRound, windowKey,
  type ChainPort, type LlmClient, type MarketData, type MarketSnapshot, type Candidate, type AgentConfig,
} from "../src/index.ts";

const utc = (s: string) => Math.floor(Date.parse(s) / 1000);
// Friday 2026-12-11, 11:00 ET = 16:00Z. Ten weekdays of history give the breakout setup a sample.
const NOW = utc("2026-12-11T16:00:00Z");

/** Hourly history where every day's 10:00->11:00 ET hour rises 0.5% and the 12:00 ET price rises again. */
function history(): Point[] {
  const pts: Point[] = [];
  for (let t = NOW - 30 * 86_400; t <= NOW; t += 3600) {
    const etHour = (((t - 5 * 3600) % 86_400) + 86_400) % 86_400 / 3600;
    const day = Math.floor((t - 5 * 3600) / 86_400);
    const base = 100 + (day % 3);
    const p = etHour === 11 ? base * 1.005 : etHour === 12 ? base * 1.008 : base;
    pts.push({ t, p });
  }
  return pts;
}

class FakeMarket implements MarketData {
  constructor(private pts: Point[], private priceAge = 20) {}
  async series(asset: string): Promise<PriceSeries> {
    return { asset, coingeckoId: "x", endpoint: "fake", from: this.pts[0].t, to: NOW, points: this.pts.filter((p) => p.t <= NOW) };
  }
  async latest() { return { usd: this.pts[this.pts.length - 1].p, time: NOW - this.priceAge }; }
  async perps() { return [{ venue: "Fake Perps", usd: 101 }]; }
}

const signerKey = nacl.sign.keyPair();
const arena = new PublicKey("11111111111111111111111111111112");

class FakeChain implements ChainPort {
  commits: Parameters<ChainPort["commit"]>[0][] = [];
  constructor(public open = 0, public chainNow = NOW) {}
  async now() { return this.chainNow; }
  async openCalls() { return this.open; }
  async callHorizons(_id: number, asset: string) {
    return this.commits.filter((c) => c.asset === asset).map((c) => c.horizon - (c.horizon % 3600));
  }
  async commit(p: Parameters<ChainPort["commit"]>[0]) {
    this.commits.push(p);
    return { signature: `sig${this.commits.length}`, seq: BigInt(this.commits.length - 1) };
  }
}

const fakeSigner = (age = 20) => ({
  async signLatest(asset: string) {
    return signPrice({ arena, asset, price: 100_50000000n, priceTime: NOW - age }, signerKey.secretKey);
  },
});

class FakeLlm implements LlmClient {
  prompts: string[] = [];
  constructor(private reply: (user: string) => string) {}
  async complete(_s: string, user: string) {
    this.prompts.push(user);
    return { text: this.reply(user), tokens: 500 };
  }
}

const snapshot = (): MarketSnapshot => ({
  now: NOW, regime: "open",
  prices: { NVDAx: { usd: 100.5, ageSecs: 20 }, TSLAx: { usd: 100.5, ageSecs: 20 } },
  perps: {},
});

function deps(over: Partial<Parameters<typeof runAgentRound>[2]> = {}, llm?: LlmClient) {
  return {
    market: new FakeMarket(history()),
    chain: new FakeChain(),
    signer: fakeSigner(),
    store: new MemoryBacktestStore(),
    state: new AgentState(),
    caps: { dailyCalls: 40, dailyTokens: 200_000 },
    llm: () => llm ?? null,
    ...over,
  };
}

const scalper = ROSTER.find((a) => a.name === "Groq Scalper")!;
const baseline = ROSTER.find((a) => a.provider === "none")!;

test("roster fits the on-chain fields and ids are in order", () => {
  ROSTER.forEach((a, i) => {
    assert.equal(a.agentId, i);
    assert.ok(Buffer.byteLength(a.name) <= 32);
    assert.ok(Buffer.byteLength(a.modelLabel) <= 16, a.modelLabel);
  });
});

test("decision parser accepts only the fixed shape", () => {
  const cands = [{ key: "first_hour_breakout:NVDAx" }] as Candidate[];
  assert.deepEqual(parseDecision('{"decision":"skip","reason":"weak edge"}', cands, 1000), { decision: "skip", reason: "weak edge" });
  const ok = parseDecision('{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":500,"reason":"x"}', cands, 1000);
  assert.equal((ok as { sizeBps: number }).sizeBps, 500);
  for (const bad of [
    "not json",
    '{"decision":"call","candidate":"made_up:NVDAx","size_bps":5,"reason":"x"}',
    '{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":5000,"reason":"x"}',
    '{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":5.5,"reason":"x"}',
    '{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":5,"reason":"x","direction":"short"}',
    '{"decision":"maybe","reason":"x"}',
    `{"decision":"skip","reason":"${"a".repeat(201)}"}`,
  ]) assert.ok("error" in parseDecision(bad, cands, 1000), bad);
});

test("an LLM agent commits the candidate it picked, with backtest hash and memo", async () => {
  const llm = new FakeLlm(() => '{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":800,"reason":"Breakout backtest is positive."}');
  const d = deps({}, llm);
  const r = await runAgentRound(scalper, snapshot(), d);
  assert.equal(r.outcome, "call", r.detail);
  const c = (d.chain as FakeChain).commits[0];
  assert.equal(c.asset, "NVDAx");
  assert.equal(c.direction, 0);
  assert.equal(c.sizeBps, 800);
  assert.equal(c.horizon, NOW + 3600);
  assert.ok(await d.store.get(c.backtestHash.toString("hex")), "backtest JSON stored under its hash");
  assert.match(c.memo, /^tokay:v1 bt=[0-9a-f]{64} setup=first_hour_breakout asset=NVDAx range=\d+-\d+ reason=Breakout backtest is positive\.$/);
  assert.equal(decodePriceMessage(c.price.message).asset, "NVDAx");
  assert.match(llm.prompts[0], /backtest90d/);
});

test("the same window is not traded twice", async () => {
  const llm = new FakeLlm(() => '{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":800,"reason":"again"}');
  const d = deps({}, llm);
  await runAgentRound(scalper, snapshot(), d);
  assert.ok(d.state.windowUsed(windowKey(scalper.agentId, { setup: "first_hour_breakout", asset: "NVDAx", horizon: NOW + 3600 })));
  const r2 = await runAgentRound(scalper, snapshot(), d);
  assert.equal((d.chain as FakeChain).commits.length, 1, r2.detail);
});

test("invalid model output is a logged skip, and usage still counts", async () => {
  const d = deps({}, new FakeLlm(() => "Sure! I think long NVDA."));
  const r = await runAgentRound(scalper, snapshot(), d);
  assert.equal(r.outcome, "skip");
  assert.equal(r.step, "llm-output");
  assert.equal(d.state.usage(scalper.agentId, NOW).calls, 1);
});

test("a skipped window is not asked again", async () => {
  const llm = new FakeLlm(() => '{"decision":"skip","reason":"weak"}');
  const d = deps({}, llm);
  await runAgentRound(scalper, snapshot(), d);
  const r = await runAgentRound(scalper, snapshot(), d);
  assert.equal(r.step, "setups");
  assert.equal(llm.prompts.length, 1);
});

test("the daily cap stops the model call", async () => {
  const llm = new FakeLlm(() => '{"decision":"skip","reason":"x"}');
  const d = deps({ caps: { dailyCalls: 1, dailyTokens: 200_000 } }, llm);
  await runAgentRound(scalper, snapshot(), d);
  d.state = new AgentState(); // fresh windows, same day usage would be lost too; reuse usage below
  d.state.recordUsage(scalper.agentId, NOW, 10);
  const r = await runAgentRound(scalper, snapshot(), d);
  assert.equal(r.step, "llm-cap");
  assert.equal(llm.prompts.length, 1);
});

test("risk rules: open-call limit and stale price turn calls into skips", async () => {
  const pick = () => new FakeLlm(() => '{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":800,"reason":"x"}');
  const full = deps({ chain: new FakeChain(scalper.risk.maxOpenCalls) }, pick());
  assert.equal((await runAgentRound(scalper, snapshot(), full)).step, "risk");
  const stale = deps({ signer: fakeSigner(100) }, pick());
  const r = await runAgentRound(scalper, snapshot(), stale);
  assert.equal(r.step, "risk");
  assert.match(r.detail, /100s old/);
  assert.equal((stale.chain as FakeChain).commits.length, 0);
});

test("baseline commits with no model; no signal means a skip", async () => {
  const d = deps();
  const r = await runAgentRound(baseline, snapshot(), d);
  assert.equal(r.outcome, "call", r.detail);
  assert.equal((d.chain as FakeChain).commits[0].direction, 0);
  const night: MarketSnapshot = { ...snapshot(), now: NOW + 8 * 3600, regime: "overnight" };
  const r2 = await runAgentRound(scalper, night, deps({}, new FakeLlm(() => "{}")));
  assert.equal(r2.step, "setups");
});

test("prompt gives the model candidates and backtests, not a free direction", () => {
  const agent: AgentConfig = scalper;
  const p = buildPrompt({ agentName: agent.name, style: agent.style, maxSizeBps: 1000, snapshot: snapshot(), candidates: [] });
  assert.match(p.system, /"decision":"call"\|"skip"/);
  assert.doesNotMatch(p.system, /"direction"/);
});

test("a restart with empty state does not commit the same call twice", async () => {
  const llm = new FakeLlm(() => '{"decision":"call","candidate":"first_hour_breakout:NVDAx","size_bps":800,"reason":"x"}');
  const d = deps({}, llm);
  await runAgentRound(scalper, snapshot(), d);
  d.state = new AgentState(); // server restarted, disk wiped
  const r = await runAgentRound(scalper, snapshot(), d);
  assert.equal((d.chain as FakeChain).commits.length, 1);
  // NVDAx is no longer offered to the model, so its pick is rejected; TSLAx is still a candidate.
  assert.equal(r.step, "llm-output");
  assert.doesNotMatch(llm.prompts[1], /first_hour_breakout:NVDAx/);
  assert.match(llm.prompts[1], /first_hour_breakout:TSLAx/);
});
