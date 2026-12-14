import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCheckRequest, runPaidCheck, type CheckOutput, type PaidCheckDeps } from "../src/lib/paid-check.js";

const isMarket = (s: string) => (s.toLowerCase() === "nvdax" ? "NVDAx" : null);
const out = (): CheckOutput => ({ request: { symbol: "NVDAx", sizeUsd: 500, budgetUsd: 100 }, checked_at: "x", check: { state: "skip", blockers: [], numbers: null, requestKey: "k" } as never, evidence: {}, execution_authorized: false });

function deps(over: Partial<PaidCheckDeps> = {}) {
  const calls = { compute: 0, settle: 0, cancel: 0 };
  const d: PaidCheckDeps = {
    compute: async () => { calls.compute++; return out(); },
    settle: async () => { calls.settle++; return { success: true, transaction: "sig", payer: "p" }; },
    cancel: async () => { calls.cancel++; },
    seen: new Map(), network: "solana:dev", price: "$0.01", ...over,
  };
  return { d, calls };
}

test("input is validated before payment: bad symbol, size or budget", () => {
  assert.ok("error" in parseCheckRequest({ symbol: "DOGE", size_usd: 1, loss_budget_usd: 1 }, isMarket));
  assert.ok("error" in parseCheckRequest({ symbol: "nvdax", size_usd: -5, loss_budget_usd: 1 }, isMarket));
  assert.ok("error" in parseCheckRequest({ symbol: "nvdax", size_usd: 100, loss_budget_usd: 200 }, isMarket));
  assert.deepEqual(parseCheckRequest({ symbol: "nvdax", size_usd: "500", loss_budget_usd: 100 }, isMarket), { symbol: "NVDAx", sizeUsd: 500, budgetUsd: 100 });
});

test("a delivered check settles once", async () => {
  const { d, calls } = deps();
  const r = await runPaidCheck("hdr", out().request, d);
  assert.equal(r.kind, "ok");
  assert.equal(calls.settle, 1);
});

test("a failed check is cancelled and never settled", async () => {
  const { d, calls } = deps({ compute: async () => { throw new Error("CoinGecko down"); } });
  const r = await runPaidCheck("hdr", out().request, d);
  assert.equal(r.kind, "error");
  assert.equal(calls.settle, 0);
});

test("the same payment again returns the same result without settling twice", async () => {
  const { d, calls } = deps();
  await runPaidCheck("hdr", out().request, d);
  const r2 = await runPaidCheck("hdr", out().request, d);
  assert.equal(r2.kind === "ok" && r2.replayed, true);
  assert.equal(calls.settle, 1);
  assert.equal(calls.compute, 1);
});

test("a failed settlement returns its error and stores nothing", async () => {
  const { d } = deps({ settle: async () => ({ success: false, status: 402, body: { error: "insufficient" } }) });
  const r = await runPaidCheck("hdr", out().request, d);
  assert.equal(r.kind === "error" && r.status, 402);
  assert.equal(d.seen.size, 0);
});
