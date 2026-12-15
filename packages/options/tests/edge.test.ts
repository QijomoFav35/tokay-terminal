import { test } from "node:test";
import assert from "node:assert/strict";
import { edgeCheck, EDGE_MIN_SAMPLES, type AgentRules, type Series } from "../src/agents.js";

const H = 3600;
const rules = (over: Partial<AgentRules> = {}): AgentRules => ({ symbols: [], direction: "calls", expiry: "1h", strikeSteps: 0, size: 1, perDay: 24, ...over });
/** Hourly closes from a list of hour-on-hour changes, starting at 100. */
function series(changes: number[], spot?: number): Series {
  let p = 100;
  const closes = [{ t: 0, p }];
  changes.forEach((c, i) => { p *= 1 + c; closes.push({ t: (i + 1) * H, p }); });
  return { symbol: "TESTx", spot: spot ?? p, closes };
}

test("a call buys when every past hour rose enough to pay more than the cost", () => {
  const s = series(Array(100).fill(0.01), 100); // +1% every hour
  const e = edgeCheck({ rules: rules(), series: s, side: "call", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 0.5 });
  assert.equal(e.ok, true);
  assert.ok(Math.abs(e.avgPayout - 1) < 1e-9); // +1% on 100 = $1 each time
  assert.equal(e.samples, 100);
});

test("the same call skips when the cost is above the average past payout plus margin", () => {
  const s = series(Array(100).fill(0.01), 100);
  const e = edgeCheck({ rules: rules(), series: s, side: "call", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 0.95 });
  assert.equal(e.ok, false); // $1 average is under $0.95 x 1.1
  assert.match(e.reason, /^Skipped/);
});

test("a put never passes on a history that only rose", () => {
  const s = series(Array(100).fill(0.01), 100);
  const e = edgeCheck({ rules: rules({ direction: "puts" }), series: s, side: "put", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 0.01 });
  assert.equal(e.avgPayout, 0);
  assert.equal(e.ok, false);
});

test("too few similar past hours is a skip, whatever the payout", () => {
  const s = series(Array(EDGE_MIN_SAMPLES - 5).fill(0.05), 100);
  const e = edgeCheck({ rules: rules(), series: s, side: "call", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 0.01 });
  assert.equal(e.ok, false);
  assert.match(e.reason, /too few/);
});

test("momentum only counts past hours where the same signal fired the same way", () => {
  const block = [0.003, 0.003, 0.003, 0, 0, 0, 0, 0, -0.003, -0.003, -0.003, 0, 0, 0, 0, 0];
  const s = series(Array(30).fill(block).flat(), 100);
  const p = s.closes.map((c) => c.p);
  // Count, independently, the hours with a 3-hour rise of 0.6% or more that have a next hour to settle on.
  let rises = 0, falls = 0;
  for (let i = 3; i + 1 < p.length; i++) { const m = (p[i] / p[i - 3] - 1) * 100; if (m >= 0.6) rises++; if (m <= -0.6) falls++; }
  const call = edgeCheck({ rules: rules({ direction: "momentum" }), series: s, side: "call", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 0.5 });
  const put = edgeCheck({ rules: rules({ direction: "momentum" }), series: s, side: "put", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 0.5 });
  const fade = edgeCheck({ rules: rules({ direction: "contrarian" }), series: s, side: "call", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 0.5 });
  assert.equal(call.samples, rises); // momentum calls: after rises only
  assert.equal(put.samples, falls); // momentum puts: after falls only
  assert.equal(fade.samples, falls); // contrarian calls: after falls only
  assert.ok(rises > 0 && falls > 0 && rises + falls < p.length - 4);
});

test("payout is capped at the contract width", () => {
  const s = series(Array(50).fill(0.5), 100); // +50% an hour
  const e = edgeCheck({ rules: rules(), series: s, side: "call", strike: 100, width: 10, hoursToExpiry: 1, costPerContract: 1 });
  assert.equal(e.avgPayout, 10);
});
