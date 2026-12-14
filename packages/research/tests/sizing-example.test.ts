import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sizingExample, EXAMPLE } from "../src/sizing-example.js";

test("the example is marked not live and carries its label", () => {
  const r = sizingExample(500, 100);
  assert.equal(r.live, false);
  assert.equal(r.kind, "educational_example");
  assert.match(EXAMPLE.label, /not a quote, not live, not a result/);
});

test("hand-checkable numbers at $500 and $10,000 with a $100 budget", () => {
  // buy price 100.2; quantity = size / 100.2; exit value = q * P * 0.998
  const a = sizingExample(500, 100);
  const q = 500 / 100.2;
  assert.ok(Math.abs(a.lossAtStop - (500 - q * 98 * 0.998)) < 1e-9);
  // Independently computed: loss 11.9561, T1 gain 17.9242, R 1.49917 (just under 1.5)
  assert.equal(a.lossAtStop.toFixed(2), "11.96");
  assert.equal(a.target.gain.toFixed(2), "17.92");
  assert.equal(a.target.netRR, 1.49); // truncated, never shown as 1.50
  assert.equal(a.fitsBudget, true);
  assert.equal(a.outcome, "example_low_reward"); // the exact gate fails 1.4992R
  const b = sizingExample(10_000, 100);
  assert.equal(b.lossAtStop.toFixed(2), "239.12");
  assert.equal(b.outcome, "example_over_budget_and_low_reward");
  assert.equal(b.maxSizeWithinBudget, 4181);
});

test("T2 never qualifies T1 in the example either", () => {
  const r = sizingExample(500, 100);
  assert.equal(r.target.label, "T1");
  assert.ok(r.allTargets[1].netRR >= 1.5); // T2 would pass on its own...
  assert.equal(r.meetsMinRR, false); // ...but the verdict uses T1
});

test("invalid input is reported, not computed into a verdict", () => {
  assert.equal(sizingExample(0, 100).outcome, "example_invalid");
  assert.equal(sizingExample(500, Number.NaN).outcome, "example_invalid");
});

test("the example module never touches quotes, the network or live state names", () => {
  const src = readFileSync(new URL("../src/sizing-example.ts", import.meta.url), "utf8");
  assert.ok(!/RouteQuote|tradeCheck|fetch\(|fits_budget|"ready"/.test(src));
});
