import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileBacktestStore, sha256Hex, type BacktestStore } from "@tokay/backtest";
import type { Research } from "@tokay/research";
import { ResearchDesk } from "../src/research-desk.js";

const NOW = 1_797_250_000;

function research(symbol: string, decision: Research["decision"], warn: boolean): Research {
  return {
    schema_version: "1.1", setup_id: symbol, symbol, name: symbol, kind: "crypto", as_of: "", as_of_unix: NOW,
    timeframe: "swing (daily context, hourly structure)", decision, reference_price: 100, currency: "USD",
    setup: decision.includes("short")
      ? { entry_low: 99, entry_high: 100, trigger: "none", stop_loss: 104, targets: [{ price: 90, basis: "s", netRR: 2 }], invalidation: "", expires_at: "", expires_unix: NOW + 86_400 }
      : { entry_low: 99, entry_high: 100, trigger: "none", stop_loss: 95, targets: [{ price: 110, basis: "r", netRR: 2 }], invalidation: "", expires_at: "", expires_unix: NOW + 86_400 },
    analysis: {} as Research["analysis"], reasons: [],
    auditor: { verdict: warn ? "conditional" : "approved", findings: [{ check: "Session", status: warn ? "warn" : "pass", detail: "x" }] },
    assumptions: { roundTripCostPct: 0.2, minNetRR: 1.5 }, missing_data: [], evidence: [], source: "CoinGecko API",
    eligibility: warn ? "wait" : "ready", eligibility_reasons: [], confirmation_required: warn, execution_authorized: false, disclaimer: "",
  };
}

function desk(store: BacktestStore) {
  const commits: { asset: string; backtestHash: Buffer }[] = [];
  const chain = {
    agent: async () => ({ openCalls: 0 }),
    calls: async () => [],
    now: async () => NOW,
    commit: async (c: { asset: string; backtestHash: Buffer }) => {
      commits.push(c);
      return { signature: "sig" };
    },
  };
  let px = 99.5;
  const signer = { signLatest: async () => ({ attestation: { priceTime: NOW - 10, price: BigInt(Math.round(px * 1e8)) } }) };
  return { d: new ResearchDesk({} as never, chain as never, signer as never, store), commits, setPx: (v: number) => (px = v) };
}

test("a long with an audit warning (Wait) is never sealed", async () => {
  const { d, commits } = desk(new FileBacktestStore(await mkdtemp(join(tmpdir(), "seal-"))));
  await d.seal([research("METAx", "long", true)], 8, 10);
  assert.equal(commits.length, 0);
});

test("a ready setup is sealed, and the committed hash's bytes are on disk before the commit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "seal-"));
  const store = new FileBacktestStore(dir);
  const { d, commits } = desk(store);
  const logs = await d.seal([research("ETH", "short", false)], 8, 10);
  assert.equal(commits.length, 1, JSON.stringify(logs));
  const h = commits[0].backtestHash.toString("hex");
  const bytes = await new FileBacktestStore(dir).get(h); // fresh instance, as after a restart
  assert.ok(bytes);
  assert.equal(sha256Hex(bytes!), h);
  await rm(dir, { recursive: true });
});

test("when the store loses the write, nothing is committed and the log says why", async () => {
  const lossy: BacktestStore = { put: async () => undefined, get: async () => null };
  const { d, commits } = desk(lossy);
  const logs = await d.seal([research("ETH", "short", false)], 8, 10);
  assert.equal(commits.length, 0);
  assert.match(logs[0].detail, /not durably stored/);
});

test("at seal: a price that left the band, stale research, or an expired setup is not sealed", async () => {
  const store = new FileBacktestStore(await mkdtemp(join(tmpdir(), "seal-")));
  const a = desk(store);
  a.setPx(103); // short setup band is 99-100: price ran away
  const l1 = await a.d.seal([research("ETH", "short", false)], 8, 10);
  assert.equal(a.commits.length, 0);
  assert.match(l1[0].detail, /outside the entry band/);

  const b = desk(store);
  const stale = { ...research("ETH", "short", false), as_of_unix: NOW - 3600 };
  await b.d.seal([stale], 8, 10);
  assert.equal(b.commits.length, 0);

  const c = desk(store);
  const expired = research("ETH", "short", false);
  expired.setup!.expires_unix = NOW - 1;
  await c.d.seal([expired], 8, 10);
  assert.equal(c.commits.length, 0);
});
