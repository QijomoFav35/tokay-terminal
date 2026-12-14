/**
 * One agent round, the nine steps from the architecture doc. Any failed step
 * ends the round with a logged skip rather than a guess.
 *
 *  1 regime  2 data  3 candidate setups  4 backtests  5 LLM decision
 *  6 risk rules  7 signed entry price  8 commit (+ memo with reason)  9 settle (settle.ts)
 */
import { createHash } from "node:crypto";
import { putVerified, regime, runBacktest, SETUPS, type BacktestStore, type Point } from "@tokay/backtest";
import type { SignedPrice } from "@tokay/arena-client";
import type { AgentConfig, LlmCaps } from "./config.js";
import { buildPrompt, parseDecision, type Candidate, type MarketSnapshot } from "./decision.js";
import type { LlmClient } from "./llm.js";
import type { MarketData } from "./market.js";
import type { AgentState } from "./state.js";

export interface ChainPort {
  /** Solana clock (unix seconds), from the latest confirmed block. */
  now(): Promise<number>;
  openCalls(agentId: number): Promise<number>;
  /** Horizon hours (unix seconds, floored to the hour) of this agent's existing calls on an asset. */
  callHorizons(agentId: number, asset: string): Promise<number[]>;
  /** Commits a call; returns the transaction signature and the call's sequence number. */
  commit(p: {
    agentId: number;
    asset: string;
    direction: 0 | 1;
    sizeBps: number;
    horizon: number;
    backtestHash: Buffer;
    reasonHash: Buffer;
    price: SignedPrice;
    memo: string;
  }): Promise<{ signature: string; seq: bigint }>;
}

export interface PriceSignerPort {
  signLatest(asset: string): Promise<SignedPrice>;
}

export interface RoundLog {
  t: number;
  agentId: number;
  agent: string;
  outcome: "call" | "skip" | "error";
  step: string;
  detail: string;
  candidate?: string;
  signature?: string;
  seq?: string;
  backtestSha256?: string;
  tokens?: number;
}

export interface RoundDeps {
  market: MarketData;
  chain: ChainPort;
  signer: PriceSignerPort;
  store: BacktestStore;
  state: AgentState;
  caps: LlmCaps;
  llm: (agent: AgentConfig) => LlmClient | null;
  /** Wall-clock source; injectable for tests. */
  clock?: () => number;
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** One commit per setup, asset and horizon hour: once per weekend, once per day, or once per hour. */
export const windowKey = (agentId: number, c: { setup: string; asset: string; horizon: number }) =>
  `${agentId}:${c.setup}:${c.asset}:${c.horizon - (c.horizon % 3600)}`;

export async function buildSnapshot(market: MarketData, assets: string[], now: number): Promise<MarketSnapshot> {
  const prices: MarketSnapshot["prices"] = {};
  const perps: MarketSnapshot["perps"] = {};
  for (const a of assets) {
    const p = await market.latest(a);
    prices[a] = { usd: p.usd, ageSecs: now - p.time };
    try {
      perps[a] = (await market.perps(a)).map((q) => ({ venue: q.venue, usd: q.usd, gapPct: +((q.usd / p.usd - 1) * 100).toFixed(3) }));
    } catch {
      perps[a] = [];
    }
  }
  return { now, regime: regime(now), prices, perps };
}

export async function runAgentRound(agent: AgentConfig, snapshot: MarketSnapshot, deps: RoundDeps): Promise<RoundLog> {
  const now = snapshot.now;
  const log = (outcome: RoundLog["outcome"], step: string, detail: string, extra: Partial<RoundLog> = {}): RoundLog => ({
    t: now, agentId: agent.agentId, agent: agent.name, outcome, step, detail, ...extra,
  });

  try {
    // 3 + 4: candidate setups for this regime, each with its backtest.
    const candidates: Candidate[] = [];
    const notes: string[] = [];
    for (const asset of agent.assets) {
      const series = await deps.market.series(asset, now);
      const live = snapshot.prices[asset];
      const pts: Point[] = [...series.points];
      if (live && now - live.ageSecs > pts[pts.length - 1].t) pts.push({ t: now - live.ageSecs, p: live.usd });
      for (const id of agent.setups) {
        const setup = SETUPS[id]?.();
        if (!setup) continue;
        const sig = setup.evaluate(pts, now);
        if (!sig) continue;
        if (deps.state.windowUsed(windowKey(agent.agentId, { setup: id, asset, horizon: sig.horizon }))) {
          notes.push(`${id}:${asset} already called this window`);
          continue;
        }
        const bt = runBacktest(setup, series);
        if (bt.result.metrics.trades < agent.risk.minBacktestTrades) {
          notes.push(`${id}:${asset} backtest has ${bt.result.metrics.trades} trades`);
          continue;
        }
        try {
          await putVerified(deps.store, bt); // read back before any hash can reach the chain
        } catch {
          notes.push(`${id}:${asset} backtest not durably stored; skipped`);
          continue;
        }
        candidates.push({
          key: `${id}:${asset}`, setup: id, setupDescription: setup.description, asset,
          direction: sig.direction, horizon: sig.horizon, basis: sig.basis,
          backtest: { sha256: bt.sha256, metrics: bt.result.metrics, from: series.from, to: series.to },
        });
      }
    }
    // The chain is the record: never commit a second call on the same asset and horizon hour,
    // even if this server restarted and lost its window state.
    for (let i = candidates.length - 1; i >= 0; i--) {
      const c = candidates[i];
      const hours = await deps.chain.callHorizons(agent.agentId, c.asset);
      if (hours.includes(c.horizon - (c.horizon % 3600))) {
        notes.push(`${c.key} already on-chain for this horizon`);
        deps.state.markWindow(windowKey(agent.agentId, c), now);
        candidates.splice(i, 1);
      }
    }
    if (!candidates.length) {
      return log("skip", "setups", `No setup signal in regime ${snapshot.regime}${notes.length ? ` (${notes.join("; ")})` : ""}`);
    }

    // 5: decision. The baseline takes its rule with no model.
    let choice: { candidate: Candidate; sizeBps: number; reason: string; tokens?: number };
    if (agent.provider === "none") {
      choice = { candidate: candidates[0], sizeBps: agent.risk.maxSizeBps, reason: "Baseline: always calls up." };
    } else {
      const u = deps.state.usage(agent.agentId, now);
      if (u.calls >= deps.caps.dailyCalls || u.tokens >= deps.caps.dailyTokens) {
        return log("skip", "llm-cap", `Daily LLM cap reached (${u.calls} calls, ${u.tokens} tokens)`);
      }
      const client = deps.llm(agent);
      if (!client) return log("skip", "llm", "No LLM client configured");
      const prompt = buildPrompt({ agentName: agent.name, style: agent.style, maxSizeBps: agent.risk.maxSizeBps, candidates, snapshot });
      const reply = await client.complete(prompt.system, prompt.user);
      deps.state.recordUsage(agent.agentId, now, reply.tokens);
      const d = parseDecision(reply.text, candidates, agent.risk.maxSizeBps);
      if ("error" in d) return log("skip", "llm-output", `Rejected model output: ${d.error}`, { tokens: reply.tokens });
      if (d.decision === "skip") {
        // One decision per window: a model that skipped is not asked again until a new window opens.
        for (const c of candidates) deps.state.markWindow(windowKey(agent.agentId, c), now);
        return log("skip", "llm", d.reason, { tokens: reply.tokens });
      }
      choice = { candidate: candidates.find((c) => c.key === d.candidate)!, sizeBps: d.sizeBps!, reason: d.reason, tokens: reply.tokens };
    }
    const c = choice.candidate;

    // 6: risk rules, in code.
    if (choice.sizeBps > agent.risk.maxSizeBps) return log("skip", "risk", "Size above limit", { candidate: c.key });
    const open = await deps.chain.openCalls(agent.agentId);
    if (open >= agent.risk.maxOpenCalls) return log("skip", "risk", `${open} calls already open (max ${agent.risk.maxOpenCalls})`, { candidate: c.key });

    // 7: signed entry price, fresh enough for the program's 2-minute check.
    const price = await deps.signer.signLatest(c.asset);
    const chainNow = await deps.chain.now();
    const age = chainNow - price.attestation.priceTime;
    if (Math.abs(age) > agent.risk.maxPriceAgeSecs) {
      return log("skip", "risk", `CoinGecko price is ${age}s old (max ${agent.risk.maxPriceAgeSecs}s)`, { candidate: c.key });
    }
    if (c.horizon < chainNow + 75) return log("skip", "risk", "Horizon too close to commit safely", { candidate: c.key });

    // 8: commit with the reason in a memo.
    const memo = `tokay:v1 bt=${c.backtest.sha256} setup=${c.setup} asset=${c.asset} range=${c.backtest.from}-${c.backtest.to} reason=${choice.reason}`;
    if (Buffer.byteLength(memo, "utf8") > 560) return log("skip", "llm-output", "Reason too long for the on-chain memo", { candidate: c.key });
    const { signature, seq } = await deps.chain.commit({
      agentId: agent.agentId, asset: c.asset, direction: c.direction, sizeBps: choice.sizeBps, horizon: c.horizon,
      backtestHash: Buffer.from(c.backtest.sha256, "hex"), reasonHash: sha256(choice.reason), price, memo,
    });
    deps.state.markWindow(windowKey(agent.agentId, c), now);
    return log("call", "commit", `${c.direction === 0 ? "Long" : "Short"} ${c.asset} ${choice.sizeBps} bps until ${new Date(c.horizon * 1000).toISOString()}: ${choice.reason}`, {
      candidate: c.key, signature, seq: seq.toString(), backtestSha256: c.backtest.sha256, tokens: choice.tokens,
    });
  } catch (e) {
    return log("error", "round", String(e instanceof Error ? e.message : e).slice(0, 300));
  }
}
