import { test } from "node:test";
import assert from "node:assert/strict";
import { bollinger, rsi, sma } from "../src/indicators.js";

test("sma: NaN until n values, then the exact mean of the window", () => {
  const s = sma([1, 2, 3, 4, 5], 3);
  assert.ok(Number.isNaN(s[0]) && Number.isNaN(s[1]));
  assert.deepEqual(s.slice(2), [2, 3, 4]);
});

test("bollinger: population std dev, k = 2", () => {
  // window [2,4,4,4,5,5,7,9]: mean 5, population sd 2
  const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
  assert.equal(b.mid[7], 5);
  assert.equal(b.upper[7], 9);
  assert.equal(b.lower[7], 1);
  assert.ok(Number.isNaN(b.upper[6]));
});

test("bollinger: flat prices collapse the bands onto the mean", () => {
  const b = bollinger(new Array(25).fill(10));
  assert.equal(b.upper[24], 10);
  assert.equal(b.lower[24], 10);
});

test("rsi: stays within 0..100 and is 100 with no losses", () => {
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  assert.equal(rsi(up)[29], 100);
  const mixed = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i) * 5);
  for (const v of rsi(mixed).filter((x) => !Number.isNaN(x))) assert.ok(v >= 0 && v <= 100);
});
