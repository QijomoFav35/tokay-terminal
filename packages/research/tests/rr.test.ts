import { test } from "node:test";
import assert from "node:assert/strict";
import { meetsMinRR, netRRDisplay, withinBudget, levelsOrdered, units } from "../src/rr.js";

const L = { side: "long" as const, entryLow: 100, entryHigh: 100, stop: 98, costPerUnit: 0.2 };
const S = { side: "short" as const, entryLow: 100, entryHigh: 100, stop: 102, costPerUnit: 0.2 };

test("acceptance: entry 100, stop 98, cost 0.20/unit: T=103.4978 is 1.499R and fails", () => {
  assert.equal(meetsMinRR({ ...L, target: 103.4978 }, 1.5), false);
  assert.equal(netRRDisplay({ ...L, target: 103.4978 }), 1.49); // truncated, never shown as 1.50
});

test("acceptance: T=103.50 is exactly 1.5R and passes", () => {
  assert.equal(meetsMinRR({ ...L, target: 103.5 }, 1.5), true);
  assert.equal(netRRDisplay({ ...L, target: 103.5 }), 1.5);
});

test("mirror for shorts: 96.5022 fails, 96.50 passes", () => {
  assert.equal(meetsMinRR({ ...S, target: 96.5022 }, 1.5), false);
  assert.equal(meetsMinRR({ ...S, target: 96.5 }, 1.5), true);
});

test("cost in basis points of the midpoint gives the same answer as 0.20/unit at 100", () => {
  const b = { side: "long" as const, entryLow: 100, entryHigh: 100, stop: 98, costBps: 20 };
  assert.equal(meetsMinRR({ ...b, target: 103.5 }, 1.5), true);
  assert.equal(meetsMinRR({ ...b, target: 103.4978 }, 1.5), false);
});

test("the midpoint of a zone is exact (no float halving)", () => {
  // zone 99.99-100.01 -> mid 100.00
  assert.equal(meetsMinRR({ side: "long", entryLow: 99.99, entryHigh: 100.01, stop: 98, costPerUnit: 0.2, target: 103.5 }, 1.5), true);
});

test("acceptance: at ten units a $22 modeled loss fits $22 but exceeds $21.99", () => {
  const loss = 10 * (2 + 0.2); // 22.000000000000004 in floating point
  assert.equal(withinBudget(loss, 22), true);
  assert.equal(withinBudget(loss, 21.99), false);
  assert.equal(withinBudget(21.995, 21.99), false); // a fraction of a cent over still fails
});

test("a losing or zero-risk geometry never passes", () => {
  assert.equal(meetsMinRR({ ...L, target: 99 }, 1.5), false);
  assert.equal(meetsMinRR({ ...L, stop: 100.5, target: 110 }, 1.5), false);
});

test("level order: every target beyond the whole zone; long stop below LOW, short stop above HIGH", () => {
  assert.equal(levelsOrdered("long", 99, 101, 97, [103, 106]), true);
  assert.equal(levelsOrdered("long", 99, 101, 97, [103, 100.5]), false); // T2 inside the zone
  assert.equal(levelsOrdered("long", 99, 101, 99, [103]), false); // stop at LOW
  assert.equal(levelsOrdered("short", 99, 101, 103, [97, 95]), true);
  assert.equal(levelsOrdered("short", 99, 101, 100.5, [97]), false); // stop inside the zone
  assert.equal(levelsOrdered("short", 99, 101, 103, [97, 99.5]), false);
});

test("units are exact for 8 decimals", () => {
  assert.equal(units(0.1) + units(0.2), units(0.3));
  assert.equal(units(1.23456789), 123456789n);
});

import { gateTargets } from "../src/rr.js";

test("a bad second target is rejected with its own label; T1 stays T1", () => {
  const g = gateTargets("long", 99, 101, 97, [{ price: 106, basis: "r1", netRR: 0 }, { price: 100.5, basis: "inside zone", netRR: 0 }], 20, 1.5);
  // distance order puts 100.5 first, so it is T1 and is rejected; 106 stays T2, not relabelled T1
  assert.deepEqual(g.rejected.map((t) => [t.label, t.reason]), [["T1", "not beyond the whole entry zone"]]);
  assert.deepEqual(g.passing.map((t) => t.label), ["T2"]);
});

test("a failing T1 stays visible as T1 while a qualifying T2 is published as T2", () => {
  const g = gateTargets("long", 100, 100, 98, [{ price: 103.4978, basis: "near", netRR: 0 }, { price: 106, basis: "far", netRR: 0 }], 20, 1.5);
  assert.equal(g.rejected[0].label, "T1");
  assert.match(g.rejected[0].reason, /1\.49R/);
  assert.equal(g.passing[0].label, "T2");
});

test("one-unit cost increase past the threshold flips pass to fail", () => {
  const base = { side: "long" as const, entryLow: 100, entryHigh: 100, stop: 98, target: 103.5 };
  assert.equal(meetsMinRR({ ...base, costPerUnit: 0.2 }, 1.5), true);
  assert.equal(meetsMinRR({ ...base, costPerUnit: 0.20000001 }, 1.5), false); // +1e-8
  assert.equal(meetsMinRR({ ...base, costBps: 20.01 }, 1.5), false); // +0.01 bp
});
