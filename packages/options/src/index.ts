/**
 * Pricing for capped (spread) options on xStocks.
 *
 * A capped call pays min(max(S - K, 0), W); a capped put pays min(max(K - S, 0), W).
 * Value = Black-Scholes(K) - Black-Scholes(K + W) for calls, P(K) - P(K - W) for puts,
 * rates at zero. Time is in years of 24/7 trading (8,760 hours), matching the perp
 * that settles every contract.
 */

export type Side = "call" | "put";
export const HOURS_PER_YEAR = 8_760;

/** Standard normal cumulative distribution (Abramowitz-Stegun 7.1.26 via erf, |error| < 1.5e-7). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Black-Scholes value of a vanilla option with zero rates. `tYears` > 0, `vol` annualized. */
export function vanilla(side: Side, spot: number, strike: number, tYears: number, vol: number): number {
  if (strike <= 0) return side === "call" ? spot : 0;
  const intrinsic = side === "call" ? Math.max(spot - strike, 0) : Math.max(strike - spot, 0);
  if (tYears <= 0 || vol <= 0) return intrinsic;
  const sd = vol * Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + 0.5 * sd * sd) / sd;
  const d2 = d1 - sd;
  return side === "call"
    ? spot * normCdf(d1) - strike * normCdf(d2)
    : strike * normCdf(-d2) - spot * normCdf(-d1);
}

/** Value of a capped option: the vanilla minus the vanilla struck one cap width further out. */
export function capped(side: Side, spot: number, strike: number, width: number, tYears: number, vol: number): number {
  const far = side === "call" ? strike + width : strike - width;
  const v = vanilla(side, spot, strike, tYears, vol) - vanilla(side, spot, far, tYears, vol);
  return Math.min(Math.max(v, 0), width);
}

/** What a capped option pays at settlement price `s`. */
export function payoff(side: Side, strike: number, width: number, s: number): number {
  const raw = side === "call" ? s - strike : strike - s;
  return Math.min(Math.max(raw, 0), width);
}

/** Model chance of finishing in the money (any payout), under the same lognormal. */
export function probItm(side: Side, spot: number, strike: number, tYears: number, vol: number): number {
  if (tYears <= 0 || vol <= 0) return payoff(side, strike, Infinity, spot) > 0 ? 1 : 0;
  const sd = vol * Math.sqrt(tYears);
  const d2 = (Math.log(spot / strike) - 0.5 * sd * sd) / sd;
  return side === "call" ? normCdf(d2) : normCdf(-d2);
}

/**
 * Annualized volatility from hourly closes: EWMA of squared log returns (RiskMetrics,
 * lambda 0.94), seeded with the sample variance of the first `seed` returns.
 * Returns null with fewer than `seed + 1` usable returns.
 */
export function ewmaVol(closes: number[], lambda = 0.94, seed = 24): number | null {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1], b = closes[i];
    if (a > 0 && b > 0) r.push(Math.log(b / a));
  }
  if (r.length < seed + 1) return null;
  let v = r.slice(0, seed).reduce((s, x) => s + x * x, 0) / seed;
  for (let i = seed; i < r.length; i++) v = lambda * v + (1 - lambda) * r[i] * r[i];
  return Math.sqrt(v * HOURS_PER_YEAR);
}

export interface PricingParams {
  /** Lowest volatility quoted. */
  volFloor: number;
  /** Volatility points added to the estimate: the pool's edge. */
  volMarkup: number;
  /** Fee as a share of the model premium. */
  feeRate: number;
  /** Minimum fee, in USD. */
  minFee: number;
}

export const DEFAULT_PARAMS: PricingParams = { volFloor: 0.2, volMarkup: 0.05, feeRate: 0.01, minFee: 0.05 };

export interface QuoteInput {
  side: Side;
  spot: number;
  strike: number;
  width: number;
  hoursToExpiry: number;
  /** Estimated annualized volatility, before floor and markup. */
  vol: number;
  /** Number of contracts; one contract is one share's worth. */
  size?: number;
}

export interface Quote {
  side: Side;
  strike: number;
  width: number;
  hoursToExpiry: number;
  quotedVol: number;
  /** Model value of one contract at the quoted volatility. */
  fairPerContract: number;
  premium: number;
  fee: number;
  /** Premium plus fee: the most the buyer can lose. */
  totalCost: number;
  maxPayout: number;
  breakeven: number;
  probItm: number;
}

const round = (v: number, dp = 6) => Math.round(v * 10 ** dp) / 10 ** dp;

export function quote(q: QuoteInput, p: PricingParams = DEFAULT_PARAMS): Quote {
  if (!(q.spot > 0 && q.strike > 0 && q.width > 0 && q.hoursToExpiry > 0 && q.vol >= 0)) throw new Error("invalid quote input");
  const size = q.size ?? 1;
  const vol = Math.max(q.vol, p.volFloor) + p.volMarkup;
  const t = q.hoursToExpiry / HOURS_PER_YEAR;
  const per = capped(q.side, q.spot, q.strike, q.width, t, vol);
  const premium = per * size;
  const fee = Math.max(premium * p.feeRate, p.minFee);
  const totalPerContract = (premium + fee) / size;
  return {
    side: q.side, strike: q.strike, width: q.width, hoursToExpiry: q.hoursToExpiry,
    quotedVol: round(vol, 4),
    fairPerContract: round(per),
    premium: round(premium),
    fee: round(fee),
    totalCost: round(premium + fee),
    maxPayout: round(q.width * size),
    breakeven: round(q.side === "call" ? q.strike + totalPerContract : q.strike - totalPerContract),
    probItm: round(probItm(q.side, q.spot, q.strike, t, vol), 4),
  };
}

/** Strike grid around spot: at the money and ±2%, ±5%, ±10%, rounded to a tick that fits the price. */
export function strikeGrid(spot: number): number[] {
  const tick = spot >= 500 ? 5 : spot >= 100 ? 1 : spot >= 20 ? 0.5 : 0.1;
  const r = (v: number) => Math.round(Math.round(v / tick) * tick * 100) / 100;
  return [...new Set([-0.1, -0.05, -0.02, 0, 0.02, 0.05, 0.1].map((m) => r(spot * (1 + m))))];
}

/** Default cap width: 10% of strike. */
export const capWidth = (strike: number) => Math.round(strike * 0.1 * 100) / 100;

export type Expiry = "1h" | "1d" | "1w";

/** Next grid expiry strictly after `now` (unix seconds): top of the hour, 20:00 UTC, or Friday 20:00 UTC. */
export function nextExpiry(kind: Expiry, now: number): number {
  const H = 3600, D = 86_400;
  if (kind === "1h") return Math.floor(now / H) * H + H;
  const day20 = Math.floor(now / D) * D + 20 * H;
  if (kind === "1d") return day20 > now ? day20 : day20 + D;
  // Unix day 0 (1970-01-01) was a Thursday; Friday is (day + 4) % 7 === 5.
  let t = day20;
  while (t <= now || (Math.floor(t / D) + 4) % 7 !== 5) t += D;
  return t;
}

/** Time-weighted average of (time, price) points inside [from, to], each held until the next point. */
export function twap(points: { t: number; p: number }[], from: number, to: number): number | null {
  const pts = points.filter((x) => x.t >= from && x.t <= to).sort((a, b) => a.t - b.t);
  if (!pts.length) return null;
  if (pts.length === 1) return pts[0].p;
  let area = 0, span = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dt = pts[i + 1].t - pts[i].t;
    area += pts[i].p * dt; span += dt;
  }
  return span > 0 ? area / span : pts[0].p;
}
