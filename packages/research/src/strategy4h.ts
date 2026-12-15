/**
 * Strategy v2: a setup on the 4-hour chart, confirmed before it is taken.
 *
 *  1. 4-hour candles are built from CoinGecko hourly candles (stamped at
 *     close); only complete 4-hour blocks are used.
 *  2. Side from the daily trend: long only when daily EMA20 > EMA50 and the
 *     close is above EMA50; short only in the mirror case.
 *  3. A pattern on the last closed 4-hour candle:
 *       engulf  - it engulfs the previous candle's body against it,
 *       pin     - a hammer (long) or shooting star (short) with a wick at
 *                 least twice the body, closing in the outer third,
 *       break   - it closes beyond the high (long) or low (short) of the
 *                 previous 10 candles.
 *     engulf and pin must also touch the 4-hour EMA20/EMA50 zone (a pullback
 *     to value, within a quarter of the 4-hour ATR).
 *  4. Confirmation: 4-hour RSI14 between 40 and 70 for a long (30 and 60 for
 *     a short), so the move is neither exhausted nor still falling.
 *  5. Entry at the candle's close. Stop beyond the candle's extreme plus a
 *     quarter of the 4-hour ATR (at least half an ATR from entry). Target at
 *     `rr` times the risk. The setup lasts `horizonDays`.
 */
import { atr, ema, rsi, type Candle } from "./indicators.js";

export type Pattern = "engulf" | "pin" | "break";

export interface V2Params {
  patterns: Pattern[];
  rr: number;
  horizonDays: number;
  trendFilter: boolean;
}

export const V2_DEFAULT: V2Params = { patterns: ["engulf", "pin", "break"], rr: 2, horizonDays: 3, trendFilter: true };

export interface V2Signal {
  side: "long" | "short";
  pattern: Pattern;
  entry: number;
  stop: number;
  target: number;
  expires: number;
  /** Plain-language reasons, in order, for the record. */
  reasons: string[];
}

const H4 = 4 * 3600;

/** Complete 4-hour candles from hourly candles stamped at close. Pure. */
export function to4h(hourly: Candle[]): Candle[] {
  const buckets = new Map<number, Candle[]>();
  for (const c of hourly) {
    const close = Math.ceil(c.t / H4) * H4;
    const b = buckets.get(close);
    if (b) b.push(c); else buckets.set(close, [c]);
  }
  const out: Candle[] = [];
  for (const [t, cs] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    if (cs.length < 4) continue; // incomplete block
    cs.sort((a, b) => a.t - b.t);
    out.push({ t, o: cs[0].o, h: Math.max(...cs.map((x) => x.h)), l: Math.min(...cs.map((x) => x.l)), c: cs[cs.length - 1].c });
  }
  return out;
}

export function dailyTrend(daily: Candle[]): "up" | "down" | "none" {
  if (daily.length < 55) return "none";
  const cl = daily.map((d) => d.c);
  const e20 = ema(cl, 20).at(-1)!, e50 = ema(cl, 50).at(-1)!, last = cl.at(-1)!;
  if (e20 > e50 && last > e50) return "up";
  if (e20 < e50 && last < e50) return "down";
  return "none";
}

/** The v2 signal at the close of the last 4-hour candle given, or null. Pure. */
export function signal4h(daily: Candle[], bars: Candle[], p: V2Params = V2_DEFAULT): V2Signal | null {
  if (bars.length < 60) return null;
  const trend = dailyTrend(daily);
  const sides: ("long" | "short")[] = p.trendFilter ? (trend === "up" ? ["long"] : trend === "down" ? ["short"] : []) : ["long", "short"];
  if (!sides.length) return null;
  const cl = bars.map((b) => b.c);
  const e20 = ema(cl, 20).at(-1)!, e50 = ema(cl, 50).at(-1)!;
  const a = atr(bars, 14).at(-1)!, r = rsi(cl, 14).at(-1)!;
  if (!(a > 0) || !Number.isFinite(r)) return null;
  const b = bars.at(-1)!, prev = bars.at(-2)!;
  const range = b.h - b.l, body = Math.abs(b.c - b.o);
  const zoneHi = Math.max(e20, e50) + 0.25 * a, zoneLo = Math.min(e20, e50) - 0.25 * a;
  const prior = bars.slice(-11, -1);

  for (const side of sides) {
    const long = side === "long";
    const touched = long ? b.l <= zoneHi && b.c >= zoneLo : b.h >= zoneLo && b.c <= zoneHi;
    let pattern: Pattern | null = null;
    if (p.patterns.includes("engulf") && touched) {
      const ok = long
        ? prev.c < prev.o && b.c > b.o && b.c >= prev.o && b.o <= prev.c
        : prev.c > prev.o && b.c < b.o && b.c <= prev.o && b.o >= prev.c;
      if (ok && body > Math.abs(prev.c - prev.o)) pattern = "engulf";
    }
    if (!pattern && p.patterns.includes("pin") && touched && range > 0) {
      const wick = long ? Math.min(b.o, b.c) - b.l : b.h - Math.max(b.o, b.c);
      const outer = long ? b.c - b.l >= (2 / 3) * range : b.h - b.c >= (2 / 3) * range;
      if (wick >= 2 * Math.max(body, range * 0.05) && outer) pattern = "pin";
    }
    if (!pattern && p.patterns.includes("break")) {
      const ok = long ? b.c > Math.max(...prior.map((x) => x.h)) : b.c < Math.min(...prior.map((x) => x.l));
      if (ok) pattern = "break";
    }
    if (!pattern) continue;
    const rsiOk = long ? r >= 40 && r <= 70 : r >= 30 && r <= 60;
    if (!rsiOk) continue;
    const entry = b.c;
    let stop = long ? b.l - 0.25 * a : b.h + 0.25 * a;
    if (Math.abs(entry - stop) < 0.5 * a) stop = long ? entry - 0.5 * a : entry + 0.5 * a;
    const risk = Math.abs(entry - stop);
    const target = long ? entry + p.rr * risk : entry - p.rr * risk;
    if (!long && target <= 0) continue;
    return {
      side, pattern, entry, stop, target, expires: b.t + p.horizonDays * 86_400,
      reasons: [
        `Daily trend ${trend}${p.trendFilter ? `, so ${side}s only` : ""}.`,
        `4-hour ${pattern === "engulf" ? "engulfing candle" : pattern === "pin" ? (long ? "hammer" : "shooting star") : long ? "close above the last 10 highs" : "close below the last 10 lows"}${pattern !== "break" ? " at the EMA20/50 zone" : ""}.`,
        `4-hour RSI ${r.toFixed(1)} inside ${long ? "40–70" : "30–60"}.`,
        `Stop beyond the candle plus a quarter ATR; target ${p.rr}R.`,
      ],
    };
  }
  return null;
}
