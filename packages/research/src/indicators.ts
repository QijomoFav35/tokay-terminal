/**
 * Deterministic indicators. All arithmetic happens here, never in a model.
 * Conventions: EMA seeded with the SMA of the first `n` closes; RSI and ATR use
 * Wilder's smoothing. Inputs are candles sorted oldest first.
 */

export interface Candle {
  t: number; // unix seconds, candle open time as CoinGecko reports it
  o: number;
  h: number;
  l: number;
  c: number;
}

export function ema(values: number[], n: number): number[] {
  const out: number[] = new Array(values.length).fill(Number.NaN);
  if (values.length < n) return out;
  let prev = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  const k = 2 / (n + 1);
  for (let i = n; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(closes: number[], n = 14): number[] {
  const out: number[] = new Array(closes.length).fill(Number.NaN);
  if (closes.length <= n) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= n;
  loss /= n;
  out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function atr(c: Candle[], n = 14): number[] {
  const out: number[] = new Array(c.length).fill(Number.NaN);
  if (c.length <= n) return out;
  const tr = c.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c))));
  let prev = tr.slice(1, n + 1).reduce((a, b) => a + b, 0) / n;
  out[n] = prev;
  for (let i = n + 1; i < c.length; i++) {
    prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

export interface Level {
  price: number;
  kind: "support" | "resistance";
  touches: number;
  lastTouch: number;
}

/**
 * Support and resistance from swing pivots (a high or low that is the extreme
 * of `w` candles on each side), clustered when pivots are within `tol` of each
 * other. Levels are then classified against the current price.
 */
export function levels(c: Candle[], price: number, tol: number, w = 3): Level[] {
  const piv: { p: number; t: number }[] = [];
  for (let i = w; i < c.length - w; i++) {
    const win = c.slice(i - w, i + w + 1);
    if (c[i].h === Math.max(...win.map((x) => x.h))) piv.push({ p: c[i].h, t: c[i].t });
    if (c[i].l === Math.min(...win.map((x) => x.l))) piv.push({ p: c[i].l, t: c[i].t });
  }
  piv.sort((a, b) => a.p - b.p);
  const clusters: { ps: number[]; last: number }[] = [];
  for (const x of piv) {
    const cl = clusters[clusters.length - 1];
    if (cl && x.p - cl.ps[cl.ps.length - 1] <= tol) {
      cl.ps.push(x.p);
      cl.last = Math.max(cl.last, x.t);
    } else clusters.push({ ps: [x.p], last: x.t });
  }
  return clusters.map((cl) => {
    const p = cl.ps.reduce((a, b) => a + b, 0) / cl.ps.length;
    return { price: p, kind: p < price ? "support" : "resistance", touches: cl.ps.length, lastTouch: cl.last } as Level;
  });
}

export type Trend = "up" | "down" | "range";

/** Trend from closes: above both EMAs with EMA20 over EMA50 and rising = up; mirror = down. */
export function trend(closes: number[]): { trend: Trend; ema20: number; ema50: number; slope20: number } {
  const e20 = ema(closes, 20), e50 = ema(closes, 50);
  const last = closes.length - 1;
  const a = e20[last], b = e50[last], prev = e20[Math.max(0, last - 5)];
  const slope20 = Number.isFinite(prev) && prev !== 0 ? (a - prev) / prev : 0;
  const p = closes[last];
  let t: Trend = "range";
  if (p > a && a > b && slope20 > 0) t = "up";
  else if (p < a && a < b && slope20 < 0) t = "down";
  return { trend: t, ema20: a, ema50: b, slope20 };
}

export const last = <T,>(a: T[]) => a[a.length - 1];
export const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

/** Simple moving average of the last `n` values; NaN until `n` values exist. */
export function sma(values: number[], n: number): number[] {
  const out: number[] = new Array(values.length).fill(Number.NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/**
 * Bollinger Bands: SMA(n) with bands at `k` population standard deviations of
 * the same `n` closes (the standard convention, n = 20, k = 2).
 */
export function bollinger(closes: number[], n = 20, k = 2): { mid: number[]; upper: number[]; lower: number[] } {
  const mid = sma(closes, n);
  const upper: number[] = new Array(closes.length).fill(Number.NaN);
  const lower: number[] = new Array(closes.length).fill(Number.NaN);
  for (let i = n - 1; i < closes.length; i++) {
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(v / n);
    upper[i] = mid[i] + k * sd;
    lower[i] = mid[i] - k * sd;
  }
  return { mid, upper, lower };
}
