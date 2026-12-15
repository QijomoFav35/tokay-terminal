import { test } from "node:test";
import assert from "node:assert/strict";
import { fairValueFrom, premiumPct } from "../src/fair-value.js";
import { tradeCheck, quoteKey, type CheckInput, type RouteQuote, type SharedView } from "../src/trade-check.js";

const NOW = 1_797_250_000;
const view: SharedView = {
  symbol: "NVDAx", direction: "long", shared: { state: "ready", blockers: [] },
  setup: { entry_low: 99, entry_high: 101, stop_loss: 98, targets: [{ label: "T1", price: 104, basis: "r" }] },
  reference: { usd: 100, time: NOW - 30 }, researchAsOf: NOW - 300,
};
const mint = { ok: true, mint: "M", program: "token-2022" as const, decimals: 8, multiplier: 1, reasons: [] };
const quote = (size: number): RouteQuote => {
  const qty = size / 100.1;
  return { key: quoteKey("NVDAx", size, "long"), fetchedAt: NOW - 5, source: "t", buy: { usdcIn: size, tokenOutUi: qty, feeBps: 10, router: "x" }, sell: { tokenInUi: qty, usdcOut: qty * 99.9, feeBps: 10, router: "x" } };
};
const run = (over: Partial<CheckInput>) => tradeCheck({ view, sizeUsd: 500, budgetUsd: 100, quote: quote(500), mint, now: NOW, ...over });

test("fair value is the median perp price", () => {
  assert.equal(fairValueFrom([{ venue: "a", usd: 101 }, { venue: "b", usd: 99 }, { venue: "c", usd: 100 }])!.usd, 100);
  assert.equal(fairValueFrom([{ venue: "a", usd: 101 }, { venue: "b", usd: 99 }])!.usd, 100);
  assert.equal(fairValueFrom([]), null);
  assert.ok(Math.abs(premiumPct(101, { usd: 100, venues: [] }) - 1) < 1e-12);
});

test("a buy at or near fair value is unaffected", () => {
  assert.equal(run({ fairValue: { usd: 100, venues: ["Hyperliquid"] } }).state, "fits_budget");
});

test("a buy more than 0.5% above fair value waits, with the gap in the reason", () => {
  const r = run({ fairValue: { usd: 99, venues: ["Hyperliquid"] } }); // all-in 100.1 vs 99 = +1.11%
  assert.equal(r.state, "wait");
  const b = r.blockers.find((x) => x.code === "above_fair_value")!;
  assert.match(b.reason, /1\.11% above its fair value of \$99\.00/);
});

test("without a quote, the CoinGecko price is compared, once", () => {
  const r = run({ quote: null, fairValue: { usd: 99, venues: ["Hyperliquid"] } });
  assert.equal(r.blockers.filter((x) => x.code === "above_fair_value").length, 1);
  assert.match(r.blockers.find((x) => x.code === "above_fair_value")!.reason, /The CoinGecko price/);
});
