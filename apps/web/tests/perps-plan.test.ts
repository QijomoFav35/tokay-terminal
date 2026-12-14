import { test } from "node:test";
import assert from "node:assert/strict";
import { hlPrice, hlSize, planShort, type PerpInput } from "../src/lib/perps-plan.js";

const base = (): PerpInput => ({
  setup: { entry_low: 266, entry_high: 270, stop_loss: 278.8, target: 250.42, expires_unix: 2_000 },
  market: { coin: "xyz:GOOGL", assetId: 110012, szDecimals: 3, maxLeverage: 20, markPx: 268 },
  sizeUsd: 500, budgetUsd: 100, withdrawableUsd: 1000, now: 1_000,
});

test("hlPrice keeps 5 significant figures and the decimal cap", () => {
  assert.equal(hlPrice(266.66, 3), "266.66");
  assert.equal(hlPrice(266.6666, 3), "266.67");
  assert.equal(hlPrice(46683.8, 5), "46684");
  assert.equal(hlPrice(0.123456, 0), "0.12346");
  assert.equal(hlPrice(1.23456, 5), "1.2");
  assert.equal(hlPrice(250, 3), "250");
});

test("hlSize floors to the size decimals", () => {
  assert.equal(hlSize(1.8657, 3), 1.865);
  assert.equal(hlSize(2, 3), 2);
});

test("a short inside the band, within budget and margin plans three orders", () => {
  const p = planShort(base());
  assert.equal(p.ok, true, p.reasons.join(" "));
  // size-limited: 500/268 = 1.865 (budget allows 100/(10.8+0.536)= 8.82)
  assert.equal(p.qty, 1.865);
  assert.equal(p.leverage, 3);
  assert.equal(p.orders.length, 3);
  const [entry, tp, sl] = p.orders;
  assert.equal(entry.b, false); assert.equal(entry.r, false);
  assert.deepEqual(tp.t, { trigger: { isMarket: true, triggerPx: "250.42", tpsl: "tp" } }); assert.equal(tp.r, true); assert.equal(tp.b, true);
  assert.deepEqual(sl.t, { trigger: { isMarket: true, triggerPx: "278.8", tpsl: "sl" } }); assert.equal(sl.r, true);
  assert.ok(p.lossAtStopUsd <= 100);
});

test("the loss budget limits size when it is tighter than the order size", () => {
  const p = planShort({ ...base(), budgetUsd: 15 });
  assert.ok(p.lossAtStopUsd <= 15 + 1e-9);
  assert.ok(p.qty < 1.865);
});

test("outside the entry band, below 1.5R, under $10, or short of margin: no orders", () => {
  assert.match(planShort({ ...base(), market: { ...base().market, markPx: 272 } }).reasons.join(), /outside the entry band/);
  assert.match(planShort({ ...base(), setup: { ...base().setup, target: 262 } }).reasons.join(), /below 1.5/);
  assert.match(planShort({ ...base(), sizeUsd: 5 }).reasons.join(), /minimum is \$10/);
  const m = planShort({ ...base(), withdrawableUsd: 50 });
  assert.equal(m.ok, false); assert.equal(m.orders.length, 0); assert.match(m.reasons.join(), /margin on the xyz market/);
  assert.match(planShort({ ...base(), now: 3_000 }).reasons.join(), /expired/);
});
