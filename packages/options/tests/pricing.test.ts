import { test } from "node:test";
import assert from "node:assert/strict";
import { normCdf, vanilla, capped, payoff, ewmaVol, quote, strikeGrid, nextExpiry, twap, capWidth, HOURS_PER_YEAR } from "../src/index.js";

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("normCdf matches known values", () => {
  near(normCdf(0), 0.5, 1e-7);
  near(normCdf(1.96), 0.9750021, 1e-6);
  near(normCdf(-1), 0.1586553, 1e-6);
});

test("vanilla matches a textbook Black-Scholes value", () => {
  // S=100, K=100, T=1, vol=20%, r=0: call = 7.9656
  near(vanilla("call", 100, 100, 1, 0.2), 7.9656, 1e-3);
});

test("put-call parity holds for vanillas and for capped spreads", () => {
  for (const [S, K, T, v] of [[100, 95, 0.1, 0.4], [250, 260, 0.02, 0.6], [30, 30, 1 / HOURS_PER_YEAR, 0.3]]) {
    near(vanilla("call", S, K, T, v) - vanilla("put", S, K, T, v), S - K, 1e-6);
    // call spread K..K+W minus put spread K+W..K equals W minus (K+W - S) ... check via payoff identity:
    // capped call(K,W) + capped put(K+W,W) = W for any S (their payoffs always sum to W).
    const W = 7;
    near(capped("call", S, K, W, T, v) + capped("put", S, K + W, W, T, v), W, 1e-6);
  }
});

test("capped value stays between zero and the cap width", () => {
  for (const S of [50, 100, 150, 300]) for (const side of ["call", "put"] as const) {
    const v = capped(side, S, 100, 10, 0.05, 0.8);
    assert.ok(v >= 0 && v <= 10, `${side} ${S} ${v}`);
  }
});

test("payoff is capped and floored", () => {
  assert.equal(payoff("call", 100, 10, 105), 5);
  assert.equal(payoff("call", 100, 10, 130), 10);
  assert.equal(payoff("call", 100, 10, 90), 0);
  assert.equal(payoff("put", 100, 10, 97), 3);
  assert.equal(payoff("put", 100, 10, 50), 10);
});

test("ewmaVol recovers a known volatility on a deterministic path", () => {
  // Alternating returns of ±1% per hour: hourly variance 1e-4, annualized vol sqrt(1e-4 * 8760) = 0.9359.
  const closes = [100];
  for (let i = 0; i < 400; i++) closes.push(closes[i] * Math.exp(i % 2 ? -0.01 : 0.01));
  near(ewmaVol(closes)!, Math.sqrt(1e-4 * HOURS_PER_YEAR), 1e-9);
  assert.equal(ewmaVol([1, 2, 3]), null);
});

test("quote applies floor, markup and fee, and the buyer's loss is the total cost", () => {
  const q = quote({ side: "call", spot: 100, strike: 100, width: 10, hoursToExpiry: 24, vol: 0.1 });
  assert.equal(q.quotedVol, 0.15); // estimate 0.10 (no floor) + markup 0.05
  assert.ok(q.premium > 0 && q.premium < q.maxPayout);
  near(q.fee, Math.max(q.premium * 0.01, 0.05), 1e-6);
  near(q.totalCost, q.premium + q.fee, 1e-6);
  near(q.breakeven, 100 + q.totalCost, 1e-6);
  assert.throws(() => quote({ side: "put", spot: 0, strike: 1, width: 1, hoursToExpiry: 1, vol: 0.2 }));
});

test("strike grid is sorted, unique and centered on spot", () => {
  const g = strikeGrid(182.37);
  assert.deepEqual(g, [...g].sort((a, b) => a - b));
  assert.ok(g.includes(182));
  assert.equal(capWidth(180), 18);
});

test("expiries land on the grid and strictly after now", () => {
  const now = Date.parse("2026-12-15T04:15:00Z") / 1000; // a Tuesday
  assert.equal(new Date(nextExpiry("1h", now) * 1000).toISOString(), "2026-12-15T05:00:00.000Z");
  assert.equal(new Date(nextExpiry("1d", now) * 1000).toISOString(), "2026-12-15T20:00:00.000Z");
  assert.equal(new Date(nextExpiry("1w", now) * 1000).toISOString(), "2026-12-18T20:00:00.000Z");
  const fri = Date.parse("2026-12-18T20:00:00Z") / 1000;
  assert.equal(new Date(nextExpiry("1w", fri) * 1000).toISOString(), "2026-12-25T20:00:00.000Z");
});

test("twap weights each price by how long it held", () => {
  near(twap([{ t: 0, p: 10 }, { t: 600, p: 20 }, { t: 1800, p: 99 }], 0, 1800)!, (10 * 600 + 20 * 1200) / 1800);
  assert.equal(twap([], 0, 10), null);
});

test("seasonalVol prices quiet hours as quiet and busy hours as busy", async () => {
  const { seasonalVol } = await import("../src/index.js");
  // 60 days of hourly points: ±1% moves from 14:00 to 21:00 UTC on weekdays, ±0.1% otherwise.
  const start = Date.parse("2026-01-05T00:00:00Z") / 1000; // a Monday
  const pts = [{ t: start, p: 100 }];
  for (let i = 1; i <= 24 * 60; i++) {
    const s = start + (i - 1) * 3600, d = (Math.floor(s / 86_400) + 4) % 7, h = Math.floor((s % 86_400) / 3600);
    const busy = d >= 1 && d <= 5 && h >= 14 && h < 21;
    pts.push({ t: start + i * 3600, p: pts[i - 1].p * Math.exp((i % 2 ? 1 : -1) * (busy ? 0.01 : 0.001)) });
  }
  const now = start + 24 * 60 * 3600; // Monday 00:00 again
  const quiet = seasonalVol(pts, now, now + 3600)!;
  const busy = seasonalVol(pts, now + 15 * 3600 - 3600, now + 15 * 3600)!; // the 14:00 hour
  assert.ok(Math.abs(quiet - Math.sqrt(1e-6 * HOURS_PER_YEAR)) < 1e-9, String(quiet));
  assert.ok(Math.abs(busy - Math.sqrt(1e-4 * HOURS_PER_YEAR)) < 1e-9, String(busy));
  assert.equal(seasonalVol(pts.slice(0, 30), now, now + 3600), null);
});

test("hardcoded Anchor discriminators match sha256", async () => {
  const { createHash } = await import("node:crypto");
  const { disc } = await import("../src/chain.js");
  for (const [k, n] of [["global", "init_pool"], ["global", "fund_pool"], ["global", "buy"], ["global", "settle"], ["global", "refund_unsettled"], ["account", "Position"]] as const)
    assert.deepEqual([...disc(k, n)], [...createHash("sha256").update(`${k}:${n}`).digest().subarray(0, 8)]);
});
