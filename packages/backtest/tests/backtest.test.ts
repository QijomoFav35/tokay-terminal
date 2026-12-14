import { test } from "node:test";
import assert from "node:assert/strict";
import {
  regime, etParts, canonicalJson, sha256Hex, returnBps, computeMetrics, runBacktest,
  weekendFollow, weekendFade, alwaysUpWeekend, firstHourBreakout, meanReversion1h, alwaysUpDay,
  verifyBacktestJson, fetchHourlySeries, MemoryBacktestStore, type Point, type PriceSeries,
} from "../src/index.ts";

// Dec 2026 is EST (UTC-5). 2026-12-11 is a Friday.
const utc = (s: string) => Math.floor(Date.parse(s) / 1000);
const FRI_1600_ET = utc("2026-12-11T21:00:00Z");
const SUN_2000_ET = utc("2026-12-14T01:00:00Z");
const MON_1000_ET = utc("2026-12-14T15:00:00Z");

function hourly(from: number, to: number, price: (t: number) => number): Point[] {
  const out: Point[] = [];
  for (let t = from; t <= to; t += 3600) out.push({ t, p: price(t) });
  return out;
}
const series = (points: Point[]): PriceSeries => ({
  asset: "NVDAx", coingeckoId: "nvidia-xstock", endpoint: "test", from: points[0].t, to: points[points.length - 1].t, points,
});

test("ET clock and regimes, including DST", () => {
  assert.equal(regime(utc("2026-12-11T15:00:00Z")), "open"); // Fri 10:00 EST
  assert.equal(regime(FRI_1600_ET), "weekend");
  assert.equal(regime(utc("2026-12-13T18:00:00Z")), "weekend"); // Sunday
  assert.equal(regime(utc("2026-12-14T12:00:00Z")), "pre-market"); // Mon 07:00 EST
  assert.equal(regime(utc("2026-12-14T22:00:00Z")), "after-hours");
  assert.equal(regime(utc("2026-07-15T13:30:00Z")), "open"); // Wed 09:30 EDT
  assert.equal(regime(utc("2026-07-15T13:29:00Z")), "pre-market");
  assert.equal(etParts(SUN_2000_ET).weekday, 0);
  assert.equal(etParts(SUN_2000_ET).hour, 20);
});

test("return math matches the arena program, truncating toward zero", () => {
  assert.equal(returnBps(100, 105, 0), 500);
  assert.equal(returnBps(100, 105, 1), -500);
  assert.equal(returnBps(127.76881156, 127.77786079, 0), 0); // the devnet call
  assert.equal(returnBps(100, 99.99, 0), -1);
  assert.equal(returnBps(100, 100.019, 0), 1);
});

test("canonical JSON sorts keys and hashes deterministically", () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 3, c: "x" }] }), '{"a":[2,{"c":"x","d":3}],"b":1}');
  assert.equal(sha256Hex(canonicalJson({ a: 1, b: 2 })), sha256Hex(canonicalJson({ b: 2, a: 1 })));
  assert.throws(() => canonicalJson({ a: Number.NaN }));
});

test("max drawdown is measured on the running total", () => {
  const m = computeMetrics([100, -50, -80, 200, -10]);
  assert.equal(m.trades, 5);
  assert.equal(m.wins, 2);
  assert.equal(m.totalReturnBps, 160);
  assert.equal(m.maxDrawdownBps, 130);
  assert.equal(m.worstBps, -80);
});

// One weekend: flat at 100 to Friday close, 102 over the weekend (+2%), 103 at Monday 10:00 ET.
const weekendPts = hourly(FRI_1600_ET - 10 * 3600, MON_1000_ET + 5 * 3600, (t) =>
  t <= FRI_1600_ET ? 100 : t < MON_1000_ET ? 102 : 103,
);

test("weekend follow calls up for Monday's open and scores +0.98%", () => {
  const b = runBacktest(weekendFollow(0.005), series(weekendPts));
  assert.equal(b.result.trades.length, 1);
  const tr = b.result.trades[0];
  assert.equal(tr.decisionTime, SUN_2000_ET);
  assert.equal(tr.direction, 0);
  assert.equal(tr.horizon, MON_1000_ET);
  assert.equal(tr.entryPrice, 102);
  assert.equal(tr.exitPrice, 103);
  assert.equal(tr.returnBps, 98); // trunc(1/102 * 10000)
});

test("weekend fade takes the other side; baseline always calls up", () => {
  assert.equal(runBacktest(weekendFade(0.005), series(weekendPts)).result.trades[0].returnBps, -98);
  const base = runBacktest(alwaysUpWeekend(), series(weekendPts)).result;
  assert.equal(base.trades.length, 1);
  assert.equal(base.trades[0].direction, 0);
});

test("weekend setups stay out when the move is below the threshold", () => {
  const flat = hourly(FRI_1600_ET - 10 * 3600, MON_1000_ET + 5 * 3600, (t) => (t <= FRI_1600_ET ? 100 : 100.2));
  assert.equal(runBacktest(weekendFollow(0.005), series(flat)).result.trades.length, 0);
});

// A weekday: Friday 2026-12-11. 10:00 ET = 15:00Z, 11:00 ET = 16:00Z, 12:00 ET = 17:00Z.
test("first-hour breakout and one-hour mean reversion on a known day", () => {
  const T10 = utc("2026-12-11T15:00:00Z"), T11 = T10 + 3600, T12 = T11 + 3600;
  const prices: Record<number, number> = { [T10]: 100, [T11]: 101, [T12]: 100.5 };
  const pts = hourly(T10 - 3 * 3600, T12 + 3 * 3600, (t) => prices[t] ?? (t < T10 ? 100 : 100.5));
  const brk = runBacktest(firstHourBreakout(0.003), series(pts)).result;
  assert.equal(brk.trades.length, 1);
  assert.equal(brk.trades[0].direction, 0);
  assert.equal(brk.trades[0].returnBps, -49); // 101 -> 100.5
  const mr = runBacktest(meanReversion1h(0.008), series(pts)).result;
  assert.equal(mr.trades[0].decisionTime, T11);
  assert.equal(mr.trades[0].direction, 1); // faded the +1% hour
  assert.equal(mr.trades[0].returnBps, 49);
  const up = runBacktest(alwaysUpDay(), series(pts)).result;
  assert.equal(up.trades.length, 1);
});

test("setups never see future prices", () => {
  const s = weekendFollow(0.005);
  const visible = weekendPts.filter((p) => p.t <= SUN_2000_ET);
  assert.deepEqual(s.evaluate(visible, SUN_2000_ET), s.evaluate(weekendPts.filter((p) => p.t <= SUN_2000_ET), SUN_2000_ET));
  // Changing only post-decision prices changes the exit, never the call.
  const altered = weekendPts.map((p) => (p.t > SUN_2000_ET ? { ...p, p: 90 } : p));
  const a = runBacktest(s, series(weekendPts)).result.trades[0];
  const b = runBacktest(s, series(altered)).result.trades[0];
  assert.equal(a.direction, b.direction);
  assert.equal(a.entryPrice, b.entryPrice);
  assert.notEqual(a.exitPrice, b.exitPrice);
});

test("same data gives the same hash; the stored JSON verifies", async () => {
  const a = runBacktest(weekendFollow(), series(weekendPts));
  const b = runBacktest(weekendFollow(), { ...series(weekendPts), points: [...weekendPts].reverse() });
  assert.equal(a.sha256, b.sha256);
  assert.ok(verifyBacktestJson(a.json, a.sha256));
  assert.ok(!verifyBacktestJson(a.json.replace('"trades":1', '"trades":2'), a.sha256));
  const store = new MemoryBacktestStore();
  await store.put(a);
  assert.equal(await store.get(a.sha256), a.json);
  await assert.rejects(store.put({ ...a, json: a.json + " " }));
});

test("fetcher aligns the range to the hour and parses CoinGecko's shape", async () => {
  const seen: string[] = [];
  const now = utc("2026-12-14T05:37:12Z");
  const s = await fetchHourlySeries({
    asset: "NVDAx", to: now, days: 2, apiKey: "k",
    fetcher: async (u) => {
      seen.push(u);
      const prices = Array.from({ length: 48 }, (_, i) => [(now - 3600 * (48 - i)) * 1000, 100 + i]);
      return new Response(JSON.stringify({ prices }));
    },
  });
  assert.equal(s.to % 3600, 0);
  assert.match(seen[0], /coins\/nvidia-xstock\/market_chart\/range\?vs_currency=usd&from=\d+&to=\d+/);
  assert.equal(s.points.length, 48);
  await assert.rejects(fetchHourlySeries({ asset: "NVDAx", to: now, days: 91, apiKey: "k" }));
});
