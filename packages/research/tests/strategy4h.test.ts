import { test } from "node:test";
import assert from "node:assert/strict";
import { signal4h, to4h, dailyTrend } from "../src/strategy4h.js";

const H = 3600, H4 = 4 * H;
const c = (t: number, o: number, h: number, l: number, cl: number) => ({ t, o, h, l, c: cl });

test("to4h builds complete 4-hour blocks from hourly candles stamped at close", () => {
  const hourly = [c(H, 10, 11, 9, 10.5), c(2 * H, 10.5, 12, 10, 11), c(3 * H, 11, 11.5, 8, 9), c(4 * H, 9, 10, 8.5, 9.8), c(5 * H, 9.8, 10, 9, 9.5)];
  const b = to4h(hourly);
  assert.equal(b.length, 1); // the 8h block has only one hour so far
  assert.deepEqual(b[0], { t: H4, o: 10, h: 12, l: 8, c: 9.8 });
});

// A daily uptrend: steadily rising closes.
const upDaily = Array.from({ length: 80 }, (_, i) => c((i + 1) * 86400, 100 + i, 101 + i, 99 + i, 100.5 + i));
// 4-hour bars: rising, then a pullback, then the pattern bar last.
function bars(last: { o: number; h: number; l: number; c: number }, prevBar?: { o: number; h: number; l: number; c: number }) {
  const out = [];
  let p = 100;
  for (let i = 0; i < 70; i++) { const o = p; p += i < 60 ? 0.3 : -0.25; out.push(c((i + 1) * H4, o, Math.max(o, p) + 0.2, Math.min(o, p) - 0.2, p)); }
  if (prevBar) out.push(c(71 * H4, prevBar.o, prevBar.h, prevBar.l, prevBar.c));
  out.push(c(72 * H4, last.o, last.h, last.l, last.c));
  return out;
}

test("daily trend reads up for rising closes", () => assert.equal(dailyTrend(upDaily), "up"));

test("a bullish engulfing candle at the EMA zone in an uptrend gives a long with a 2R target", () => {
  const b = bars({ o: 114.6, h: 116.2, l: 114.4, c: 116.0 }, { o: 115.6, h: 115.7, l: 114.7, c: 114.8 });
  const s = signal4h(upDaily, b, { patterns: ["engulf"], rr: 2, horizonDays: 3, trendFilter: true });
  assert.ok(s, "expected a signal");
  assert.equal(s!.side, "long");
  assert.equal(s!.pattern, "engulf");
  assert.ok(s!.stop < 114.4);
  assert.ok(Math.abs((s!.target - s!.entry) - 2 * (s!.entry - s!.stop)) < 1e-9);
});

test("the trend filter refuses shorts in a daily uptrend", () => {
  const b = bars({ o: 116, h: 116.1, l: 114.2, c: 114.3 }, { o: 115, h: 116, l: 114.9, c: 115.9 });
  assert.equal(signal4h(upDaily, b, { patterns: ["engulf"], rr: 2, horizonDays: 3, trendFilter: true })?.side ?? null, null);
});

test("no pattern, no signal", () => {
  const b = bars({ o: 115, h: 115.2, l: 114.9, c: 115.1 }, { o: 115.1, h: 115.3, l: 114.9, c: 115 });
  assert.equal(signal4h(upDaily, b, { patterns: ["engulf", "pin"], rr: 2, horizonDays: 3, trendFilter: true }), null);
});
