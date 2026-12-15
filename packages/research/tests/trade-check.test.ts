import { test } from "node:test";
import assert from "node:assert/strict";
import { tradeCheck, verifyMint, quoteKey, ratioAtLeast, checkPriceBasis, type CheckInput, type RouteQuote, type SharedView } from "../src/trade-check.js";

const NOW = 1_797_250_000;
const view = (over: Partial<SharedView> = {}): SharedView => ({
  symbol: "NVDAx", direction: "long", shared: { state: "ready", blockers: [] },
  setup: { entry_low: 99, entry_high: 101, stop_loss: 98, targets: [{ label: "T1", price: 104, basis: "r" }] },
  reference: { usd: 100, time: NOW - 30 }, researchAsOf: NOW - 300, ...over,
});
const mint = { ok: true, mint: "M", program: "token-2022" as const, decimals: 8, multiplier: 1, reasons: [] };
// Linear costs: 0.10% + 0.00005% per dollar each way, like the approved design's curve but from a "quote".
function quote(size: number, over: Partial<RouteQuote> = {}): RouteQuote {
  const cost = 0.001 + 0.0000005 * size;
  const qty = size / (100 * (1 + cost));
  return { key: quoteKey("NVDAx", size, "long"), fetchedAt: NOW - 5, source: "test", buy: { usdcIn: size, tokenOutUi: qty, feeBps: 10, router: "x" }, sell: { tokenInUi: qty, usdcOut: qty * 100 * (1 - cost), feeBps: 10, router: "x" }, ...over };
}
const run = (size: number, budget: number, over: Partial<CheckInput> = {}) => tradeCheck({ view: view(), sizeUsd: size, budgetUsd: budget, quote: quote(size), mint, now: NOW, ...over });

test("$500 fits; $10,000 is skipped with both independent reasons and a provisional smaller size", () => {
  const a = run(500, 100);
  assert.equal(a.state, "fits_budget", JSON.stringify(a.blockers));
  const b = run(10_000, 100);
  assert.equal(b.state, "skip");
  const codes = b.blockers.map((x) => x.code);
  assert.ok(codes.includes("budget"));
  assert.match(b.blockers.find((x) => x.code === "budget")!.fix!, /Provisional: requote/);
});

test("zero quantity is invalid, not a pass", () => {
  const r = run(500, 100, { quote: quote(500, { buy: { usdcIn: 500, tokenOutUi: 0, feeBps: null, router: null } }) });
  assert.equal(r.state, "invalid");
  assert.equal(r.blockers[0].code, "zero_quantity");
});

test("invalid amounts block everything", () => {
  assert.equal(run(0, 100).state, "invalid");
  assert.equal(run(500, -1).state, "invalid");
  assert.equal(run(NaN, 100).state, "invalid");
});

test("a late response for another size is ignored (unavailable until requoted)", () => {
  const r = run(500, 100, { quote: quote(2500) });
  assert.equal(r.state, "unavailable");
  assert.equal(r.blockers[0].code, "quote_mismatch");
});

test("a stale quote is unavailable", () => {
  assert.equal(run(500, 100, { quote: quote(500, { fetchedAt: NOW - 60 }) }).blockers[0].code, "quote_stale");
});

test("a short setup is never offered as a spot buy", () => {
  const r = tradeCheck({ view: view({ direction: "short" }), sizeUsd: 500, budgetUsd: 100, quote: quote(500), mint, now: NOW });
  assert.equal(r.state, "unavailable");
  assert.equal(r.blockers[0].code, "short_on_spot");
  assert.equal(r.numbers, null);
  assert.ok(!r.blockers.some((b) => b.code.startsWith("quote") || b.code === "no_quote"), "no quote noise for a short");
});

test("price leaving the band arrives as a Wait from shared research, still listed beside other blockers", () => {
  const r = tradeCheck({
    view: view({ shared: { state: "wait", blockers: [{ state: "wait", reason: "Price 102 is outside the entry band 99â€“101." }] } }),
    sizeUsd: 10_000, budgetUsd: 100, quote: quote(10_000), mint, now: NOW,
  });
  assert.equal(r.state, "skip"); // budget failure outranks wait
  assert.ok(r.blockers.some((b) => b.code === "research" && /entry band/.test(b.reason)));
  assert.ok(r.blockers.some((b) => b.code === "budget"));
});

test("budget is exact: a loss a fraction of a cent over the budget fails", () => {
  const r = run(500, 100);
  const loss = r.numbers!.lossAtStop;
  assert.equal(run(500, loss).state, "fits_budget");
  assert.equal(run(500, Math.floor(loss * 100) / 100 - 0.0001).blockers.some((b) => b.code === "budget"), true);
});

test("one-unit cost increase past the threshold flips the reward/risk check", () => {
  assert.equal(ratioAtLeast(3.3, 2.2, 1.5), true);
  assert.equal(ratioAtLeast(3.29999999, 2.2, 1.5), false);
});

test("a quote far from CoinGecko blocks as unverifiable basis", () => {
  const q = quote(500);
  q.buy.tokenOutUi = q.buy.tokenOutUi / 1.03; // 3% worse than reference
  q.sell!.tokenInUi = q.buy.tokenOutUi;
  assert.ok(run(500, 100, { quote: q }).blockers.some((b) => b.code === "basis"));
});

test("verifyMint: effective multiplier, decimals mismatch, and a change near now", () => {
  const T22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
  const scaled = { multiplier: "1.0017", newMultiplier: "1.0028", newMultiplierEffectiveTimestamp: NOW - 10 * 86_400 };
  assert.equal(verifyMint({ mint: "M", owner: T22, decimals: 8, cgDecimals: 8, scaled, now: NOW }).multiplier, 1.0028);
  assert.equal(verifyMint({ mint: "M", owner: T22, decimals: 8, cgDecimals: 8, scaled: { ...scaled, newMultiplierEffectiveTimestamp: NOW + 10 * 86_400 }, now: NOW }).multiplier, 1.0017);
  assert.equal(verifyMint({ mint: "M", owner: T22, decimals: 8, cgDecimals: 9, scaled, now: NOW }).ok, false);
  assert.equal(verifyMint({ mint: "M", owner: T22, decimals: 8, cgDecimals: 8, scaled: { ...scaled, newMultiplierEffectiveTimestamp: NOW + 3600 }, now: NOW }).ok, false);
});

// ---- stale evidence can never produce an actionable assessment ----
test("a stale CoinGecko price (page left open) turns Fits budget into Unavailable", () => {
  assert.equal(run(500, 100).state, "fits_budget");
  const later = run(500, 100, { now: NOW + 700, quote: { ...quote(500), fetchedAt: NOW + 695 } });
  assert.equal(later.state, "unavailable");
  assert.ok(later.blockers.some((b) => b.code === "stale_reference"));
});

test("stale or undated research is never actionable", () => {
  assert.equal(tradeCheck({ view: view({ researchAsOf: NOW - 3600 }), sizeUsd: 500, budgetUsd: 100, quote: quote(500), mint, now: NOW }).state, "unavailable");
  assert.equal(tradeCheck({ view: view({ researchAsOf: null }), sizeUsd: 500, budgetUsd: 100, quote: quote(500), mint, now: NOW }).state, "unavailable");
});

test("a shared state other than Ready is never Fits budget, even with no listed reason", () => {
  for (const st of ["wait", "skip", "unavailable"] as const)
    assert.notEqual(tradeCheck({ view: view({ shared: { state: st, blockers: [] } }), sizeUsd: 500, budgetUsd: 100, quote: quote(500), mint, now: NOW }).state, "fits_budget");
});

test("exhaustive: no combination with any stale input is actionable", () => {
  const ages = [0, 601, 5000];
  for (const refAge of ages) for (const resAge of [0, 1801]) for (const qAge of [0, 31]) {
    const fresh = refAge === 0 && resAge === 0 && qAge === 0;
    const r = tradeCheck({ view: view({ reference: { usd: 100, time: NOW - refAge }, researchAsOf: NOW - resAge }), sizeUsd: 500, budgetUsd: 100, quote: { ...quote(500), fetchedAt: NOW - qAge }, mint, now: NOW });
    assert.equal(r.state === "fits_budget", fresh, `ref ${refAge} research ${resAge} quote ${qAge}`);
  }
});

// ---- price units ----
test("basis: multiplier 1 only needs route sanity", () => {
  assert.equal(checkPriceBasis({ multiplier: 1, buyPriceUi: 100.1, sellPriceUi: 99.9, reference: 100 }).ok, true);
  assert.equal(checkPriceBasis({ multiplier: 1, buyPriceUi: 103, sellPriceUi: 102.8, reference: 100 }).ok, false);
});

test("basis: NVDAx-like live numbers confirm UI units (mid near CoinGecko, raw clearly worse, tight spread)", () => {
  // From live quotes on 14 Dec: buy 127.984, sell 127.710 per UI unit, CoinGecko 127.89, multiplier 1.00282
  const b = checkPriceBasis({ multiplier: 1.0028200945446666, buyPriceUi: 127.984, sellPriceUi: 127.71, reference: 127.89 });
  assert.equal(b.ok, true, b.reason);
});

test("basis: a wide spread that cannot separate the bases is blocked", () => {
  const b = checkPriceBasis({ multiplier: 1.0028, buyPriceUi: 100.4, sellPriceUi: 99.8, reference: 100 }); // 0.6% spread vs 0.28% deviation
  assert.equal(b.ok, false);
  assert.match(b.reason, /cannot tell the units apart/);
});

test("basis: quotes that fit raw units better than UI units are blocked", () => {
  const m = 1.0075;
  const b = checkPriceBasis({ multiplier: m, buyPriceUi: 100.05 / m, sellPriceUi: 99.95 / m, reference: 100 });
  assert.equal(b.ok, false);
});

test("an uncertain basis blocks the assessment and shows no personal numbers", () => {
  const q = quote(500);
  q.sell = { ...q.sell!, usdcOut: q.sell!.usdcOut * 0.99 }; // ~1% spread
  const r = run(500, 100, { quote: q, mint: { ...mint, multiplier: 1.0028 } });
  assert.equal(r.state, "unavailable");
  assert.equal(r.numbers, null);
});

import { entryLimits, sampleSizes, compareSizes, finalAssessment } from "../src/trade-check.js";
const base = (size=500, budget=100): CheckInput => ({
  view: view(), sizeUsd: size, budgetUsd: budget, quote: quote(size), mint, now: NOW,
});

test("fixed quantity ceiling binds to the tightest check", () => {
  const limit = (budget: number, high: number, fair?: number) => entryLimits(10, 100, 0, 98, 104, budget, 1.5, high, fair);
  assert.equal(limit(20, 101).entryCeiling, 100);
  assert.equal(limit(20, 101).remainingBps, 0);
  assert.equal(limit(100, 101).entryCeiling, 100.4);
  assert.equal(limit(100, 100.1).binding, "Entry band");
  assert.equal(limit(100, 101, 99).binding, "Fair value");
  assert.ok(limit(19, 101).remainingBps < 0);
  assert.ok(entryLimits(10, 100, .01, 98, 104, 100, 1.5, 101).entryCeiling < 100);
});

test("only a quoted smaller size can trigger resize", () => {
  const i = base(4000);
  const qs = sampleSizes(4000).map(s => quote(s));
  const rejected = sampleSizes(10000).map(s => quote(s));
  assert.equal(compareSizes(base(10000), rejected).largest, null);
  const c = compareSizes(i, qs);
  assert.equal(c.largest, 1000);
  assert.equal(c.resize, true);
  assert.equal(compareSizes(i, qs.slice(1)).resize, false);
  assert.equal(compareSizes(i, [quote(1000, {key:"OTHER|1000.00|long"}),...qs.slice(1)]).resize, false);
  assert.equal(compareSizes(i, [quote(1000, {fetchedAt:NOW+1}),...qs.slice(1)]).resize, false);
  assert.equal(compareSizes(i, qs.slice(0,-1)).resize, false);
  assert.equal(compareSizes({...i,now:NOW+26}, qs).largest, null);
  assert.equal(compareSizes({...i,view:view({shared:{state:"wait",blockers:[]}})}, qs).resize, false);
  assert.deepEqual(sampleSizes(1), [1]);
  assert.deepEqual(sampleSizes(1.001), []);
  assert.deepEqual(sampleSizes(500), [125,250,375,500]);
});

test("final order assessment rejects minimum-output drift and stale evidence", () => {
  const i = base(500, 11);
  assert.ok(finalAssessment(i, 5, 500, NOW));
  assert.equal(finalAssessment(i, 4.98, 498, NOW), null);
  assert.equal(finalAssessment(i, 5, 495, NOW), null);
  assert.equal(finalAssessment(i, 5, 500, NOW+26), null);
  assert.equal(finalAssessment(i, 5, 500, NOW-10), null);
  assert.equal(finalAssessment(i, 0, 500, NOW), null);
  assert.equal(finalAssessment(i, 5, NaN, NOW), null);
  assert.equal(finalAssessment({...i, view:view({direction:"short"})},5,500,NOW),null);
});
