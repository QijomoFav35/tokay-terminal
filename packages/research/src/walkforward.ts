/**
 * Walk-forward replay of the research engine on CoinGecko history.
 *
 * At each decision time the engine sees only candles that had closed by then
 * (CoinGecko stamps OHLC candles at their close time), so nothing from the
 * future leaks in. Every published setup is then played forward on later
 * hourly candles under fixed, conservative rules:
 *
 *  - Immediate long/short: filled at the decision price (the last close).
 *  - Conditional: filled on the first later hour that trades into the entry
 *    band, as a limit order at the near edge of the band (or at the open when
 *    the hour opens beyond it).
 *  - Exit at the nearest published target or the stop, whichever is hit first.
 *    If one hour touches both, the stop is assumed. A stop gapped through exits
 *    at the open. The fill hour can stop out but never counts a target.
 *  - Unfilled or still open at the setup's expiry: no trade, or a time exit at
 *    the last close before expiry.
 *  - Results are in R (net reward / risk) after the engine's own round-trip cost.
 *  - One setup per market at a time: no new decision while one is pending or open.
 *
 * Perps are not replayed: CoinGecko /derivatives has no history, so the replay
 * runs with perps = null and states it.
 */
import { analyze, type Research } from "./engine.js";
import type { Candle } from "./indicators.js";
import type { Evidence } from "./data.js";
import type { Market } from "./universe.js";
import { signal4h, to4h, type V2Params } from "./strategy4h.js";

export interface ReplayOptions {
  /** Seconds between decisions; on the hour. Default 4 hours. */
  stepSecs?: number;
  start: number;
  end: number;
  roundTripCostPct?: number;
  minNetRR?: number;
  horizonDays?: number;
}

export type Outcome = "target" | "stop" | "time" | "unfilled";

export interface ReplayTrade {
  symbol: string;
  kind: "stock" | "crypto";
  side: "long" | "short";
  conditional: boolean;
  decidedAt: number;
  filledAt: number | null;
  exitedAt: number | null;
  entry: number | null;
  stop: number;
  target: number;
  exit: number | null;
  outcome: Outcome;
  /** Net R after costs; null when unfilled. */
  r: number | null;
  plannedRR: number;
}

export interface ReplayResult {
  symbol: string;
  decisions: number;
  noTrade: number;
  unavailable: number;
  trades: ReplayTrade[];
}

const HOUR = 3600;
const DAY = 86_400;

/** Candles closed at or before t (CoinGecko stamps candles at close). */
function upTo(c: Candle[], t: number): Candle[] {
  let lo = 0, hi = c.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (c[m].t <= t) lo = m + 1; else hi = m;
  }
  return c.slice(0, lo);
}

/** Evidence exactly as the live engine would have had it at time t. */
export function evidenceAt(market: Market, daily: Candle[], hourly: Candle[], t: number): Evidence | null {
  const h = upTo(hourly, t).filter((x) => x.t > t - 31 * DAY);
  const d = upTo(daily, t).filter((x) => x.t > t - 180 * DAY);
  if (!h.length) return null;
  const last = h[h.length - 1];
  const dayAgo = upTo(h, last.t - DAY);
  const change = dayAgo.length ? ((last.c - dayAgo[dayAgo.length - 1].c) / dayAgo[dayAgo.length - 1].c) * 100 : null;
  const src = (endpoint: string) => ({ endpoint, fetchedAt: t });
  return {
    market,
    daily: { ...src("replay:/ohlc/range daily"), data: d },
    hourly: { ...src("replay:/ohlc/range hourly"), data: h },
    quote: { ...src("replay:last hourly close"), data: { usd: last.c, time: last.t, change24hPct: change, volume24hUsd: null } },
    perps: null,
  };
}

/** Play one setup forward on hourly candles closed after `from`. Pure. */
export function playSetup(
  side: "long" | "short",
  conditional: boolean,
  setup: NonNullable<Research["setup"]>,
  decisionPrice: number,
  from: number,
  hourly: Candle[],
  costPct: number,
): Pick<ReplayTrade, "filledAt" | "exitedAt" | "entry" | "exit" | "outcome" | "r" | "target"> {
  const dir = side === "long" ? 1 : -1;
  const stop = setup.stop_loss;
  const target = setup.targets[0].price;
  const end = setup.expires_unix;
  let entry: number | null = conditional ? null : decisionPrice;
  let filledAt: number | null = conditional ? null : from;
  let lastClose: number | null = null;
  let lastT: number | null = null;

  for (const c of hourly) {
    if (c.t <= from) continue;
    if (c.t > end) break;
    let fillHour = false;
    if (entry === null) {
      const touched = side === "long" ? c.l <= setup.entry_high : c.h >= setup.entry_low;
      if (!touched) continue;
      entry = side === "long" ? Math.min(c.o, setup.entry_high) : Math.max(c.o, setup.entry_low);
      filledAt = c.t;
      fillHour = true;
    }
    lastClose = c.c;
    lastT = c.t;
    const stopHit = side === "long" ? c.l <= stop : c.h >= stop;
    const targetHit = side === "long" ? c.h >= target : c.l <= target;
    if (stopHit) {
      const exit = side === "long" ? (fillHour ? stop : Math.min(c.o, stop)) : fillHour ? stop : Math.max(c.o, stop);
      return { filledAt, exitedAt: c.t, entry, exit, outcome: "stop", r: netR(dir, entry, exit, stop, costPct), target };
    }
    if (targetHit && !fillHour) {
      return { filledAt, exitedAt: c.t, entry, exit: target, outcome: "target", r: netR(dir, entry, target, stop, costPct), target };
    }
  }
  if (entry === null) return { filledAt: null, exitedAt: null, entry: null, exit: null, outcome: "unfilled", r: null, target };
  const exit = lastClose ?? entry;
  return { filledAt, exitedAt: lastT ?? filledAt, entry, exit, outcome: "time", r: netR(dir, entry, exit, stop, costPct), target };
}

export function netR(dir: number, entry: number, exit: number, stop: number, costPct: number): number {
  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return 0;
  return (dir * (exit - entry) - (costPct / 100) * entry) / risk;
}

/** Replay one market. Deterministic for the same candles and options. */
export function replayMarket(market: Market, daily: Candle[], hourly: Candle[], o: ReplayOptions): ReplayResult {
  const step = o.stepSecs ?? 4 * HOUR;
  const cost = o.roundTripCostPct ?? 0.2;
  const out: ReplayResult = { symbol: market.symbol, decisions: 0, noTrade: 0, unavailable: 0, trades: [] };
  let busyUntil = 0;
  for (let t = Math.ceil(o.start / HOUR) * HOUR; t <= o.end; t += step) {
    if (t < busyUntil) continue;
    const ev = evidenceAt(market, daily, hourly, t);
    if (!ev) continue;
    out.decisions++;
    const r = analyze(ev, { now: t, roundTripCostPct: cost, minNetRR: o.minNetRR, horizonDays: o.horizonDays });
    if (r.decision === "unavailable") { out.unavailable++; continue; }
    if (r.decision === "no_trade" || !r.setup || r.auditor.verdict === "rejected" || !r.setup.targets.length) { out.noTrade++; continue; }
    const side = r.decision.endsWith("long") ? "long" : "short";
    const conditional = r.decision.startsWith("conditional");
    const p = playSetup(side, conditional, r.setup, r.reference_price, t, hourly, cost);
    out.trades.push({
      symbol: market.symbol, kind: market.kind, side, conditional, decidedAt: t,
      stop: r.setup.stop_loss, plannedRR: r.setup.targets[0].netRR, ...p,
    });
    busyUntil = Math.max(t + step, p.exitedAt ?? r.setup.expires_unix);
  }
  return out;
}

export interface Stats {
  trades: number;
  wins: number;
  winRate: number | null;
  avgR: number | null;
  totalR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  worstStreak: number;
  /** 95% bootstrap interval of the mean R (2,000 resamples, fixed seed). */
  avgRCI95: [number, number] | null;
  outcomes: Record<Outcome, number>;
}

/** Summary of filled trades, ordered by exit time for drawdown and streaks. */
export function summarize(trades: ReplayTrade[]): Stats {
  const outcomes: Record<Outcome, number> = { target: 0, stop: 0, time: 0, unfilled: 0 };
  for (const t of trades) outcomes[t.outcome]++;
  const filled = trades.filter((t) => t.r !== null).sort((a, b) => (a.exitedAt ?? 0) - (b.exitedAt ?? 0));
  const rs = filled.map((t) => t.r as number);
  const wins = rs.filter((r) => r > 0).length;
  const gain = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const loss = -rs.filter((r) => r < 0).reduce((a, b) => a + b, 0);
  let eq = 0, peak = 0, dd = 0, streak = 0, worst = 0;
  for (const r of rs) {
    eq += r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
    streak = r < 0 ? streak + 1 : 0; worst = Math.max(worst, streak);
  }
  const mean = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null;
  return {
    trades: rs.length, wins, winRate: rs.length ? wins / rs.length : null, avgR: mean, totalR: eq,
    profitFactor: loss > 0 ? gain / loss : null, maxDrawdownR: dd, worstStreak: worst,
    avgRCI95: rs.length >= 5 ? bootstrapCI(rs) : null, outcomes,
  };
}

function bootstrapCI(rs: number[], n = 2000): [number, number] {
  let seed = 0x9e3779b9;
  const rand = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32);
  const means: number[] = [];
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < rs.length; j++) s += rs[Math.floor(rand() * rs.length)];
    means.push(s / rs.length);
  }
  means.sort((a, b) => a - b);
  return [means[Math.floor(0.025 * n)], means[Math.floor(0.975 * n)]];
}

// ---------------------------------------------------------------- strategy v2

/** Replay strategy v2 on one market: a decision at each 4-hour close, same fill and exit rules as v1. */
export function replayMarketV2(market: Market, daily: Candle[], hourly: Candle[], o: ReplayOptions & { params: V2Params }): ReplayResult {
  const cost = o.roundTripCostPct ?? 0.2;
  const bars4 = to4h(hourly);
  const out: ReplayResult = { symbol: market.symbol, decisions: 0, noTrade: 0, unavailable: 0, trades: [] };
  let busyUntil = 0;
  for (let i = 60; i < bars4.length; i++) {
    const t = bars4[i].t;
    if (t < o.start || t > o.end || t < busyUntil) continue;
    out.decisions++;
    const d = upTo(daily, t).filter((x) => x.t > t - 180 * DAY);
    const s = signal4h(d, bars4.slice(Math.max(0, i - 199), i + 1), o.params);
    if (!s) { out.noTrade++; continue; }
    const risk = Math.abs(s.entry - s.stop);
    const setup = {
      entry_low: s.entry, entry_high: s.entry, trigger: "", stop_loss: s.stop,
      targets: [{ price: s.target, basis: "", netRR: (Math.abs(s.target - s.entry) - (cost / 100) * s.entry) / risk }],
      invalidation: "", expires_at: "", expires_unix: s.expires,
    };
    const p = playSetup(s.side, false, setup as NonNullable<Research["setup"]>, s.entry, t, hourly, cost);
    out.trades.push({ symbol: market.symbol, kind: market.kind, side: s.side, conditional: false, decidedAt: t, stop: s.stop, plannedRR: o.params.rr, ...p });
    busyUntil = Math.max(t + 1, p.exitedAt ?? s.expires);
  }
  return out;
}
