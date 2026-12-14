/**
 * Backtest runner. Walks a CoinGecko price series, asks a setup to decide at
 * each of its decision times, settles each call at the first price at or after
 * its horizon, and scores it with the arena program's exact integer math.
 */
import { canonicalJson, sha256Hex } from "./canonical.js";
import { firstAtOrAfter, type Point, type Setup } from "./setups.js";

export const BACKTEST_VERSION = 1;

/** USD -> on-chain units (USD x 10^8), as the price signer rounds them. */
export const toUnits = (usd: number): bigint => BigInt(Math.round(usd * 1e8));

/** The arena program's return: trunc((exit - entry) * 10000 / entry), negated for shorts. */
export function returnBps(entryUsd: number, exitUsd: number, direction: 0 | 1): number {
  const e = toUnits(entryUsd), x = toUnits(exitUsd);
  const bps = ((x - e) * 10_000n) / e; // BigInt division truncates toward zero, like Rust
  return Number(direction === 1 ? -bps : bps);
}

export interface Trade {
  decisionTime: number;
  direction: 0 | 1;
  entryTime: number;
  entryPrice: number;
  horizon: number;
  exitTime: number;
  exitPrice: number;
  returnBps: number;
}

export interface Metrics {
  trades: number;
  wins: number;
  hitRatePct: number;
  avgReturnBps: number;
  totalReturnBps: number;
  bestBps: number;
  worstBps: number;
  maxDrawdownBps: number;
}

export interface PriceSeries {
  asset: string;
  coingeckoId: string;
  endpoint: string;
  from: number;
  to: number;
  points: Point[];
}

export interface BacktestResult {
  version: number;
  setup: { id: string; description: string; params: Record<string, number> };
  asset: string;
  data: { source: "CoinGecko"; coingeckoId: string; endpoint: string; from: number; to: number; points: number; pointsSha256: string };
  trades: Trade[];
  metrics: Metrics;
}

export interface HashedBacktest {
  result: BacktestResult;
  json: string; // canonical JSON, the exact bytes that are hashed
  sha256: string; // hex; this is what goes on-chain
}

export function seriesHash(points: Point[]): string {
  return sha256Hex(canonicalJson(points.map((x) => [x.t, x.p])));
}

export function computeMetrics(returns: number[]): Metrics {
  const n = returns.length;
  const wins = returns.filter((r) => r > 0).length;
  const total = returns.reduce((a, b) => a + b, 0);
  let peak = 0, cum = 0, mdd = 0;
  for (const r of returns) {
    cum += r;
    peak = Math.max(peak, cum);
    mdd = Math.max(mdd, peak - cum);
  }
  return {
    trades: n,
    wins,
    hitRatePct: n ? Math.round((wins / n) * 10_000) / 100 : 0,
    avgReturnBps: n ? Math.round((total / n) * 100) / 100 : 0,
    totalReturnBps: total,
    bestBps: n ? Math.max(...returns) : 0,
    worstBps: n ? Math.min(...returns) : 0,
    maxDrawdownBps: mdd,
  };
}

export function runBacktest(setup: Setup, series: PriceSeries): HashedBacktest {
  const pts = [...series.points].sort((a, b) => a.t - b.t);
  const trades: Trade[] = [];
  for (const pt of pts) {
    if (!setup.isDecisionTime(pt.t)) continue;
    // Only data at or before the decision time is visible to the setup.
    const visible = pts.filter((x) => x.t <= pt.t);
    const sig = setup.evaluate(visible, pt.t);
    if (!sig) continue;
    const entry = visible[visible.length - 1];
    const exit = firstAtOrAfter(pts, sig.horizon, 3600);
    if (!exit) continue; // horizon beyond the data, or a gap (e.g. a holiday)
    trades.push({
      decisionTime: pt.t,
      direction: sig.direction,
      entryTime: entry.t,
      entryPrice: entry.p,
      horizon: sig.horizon,
      exitTime: exit.t,
      exitPrice: exit.p,
      returnBps: returnBps(entry.p, exit.p, sig.direction),
    });
  }
  const result: BacktestResult = {
    version: BACKTEST_VERSION,
    setup: { id: setup.id, description: setup.description, params: setup.params },
    asset: series.asset,
    data: {
      source: "CoinGecko",
      coingeckoId: series.coingeckoId,
      endpoint: series.endpoint,
      from: series.from,
      to: series.to,
      points: pts.length,
      pointsSha256: seriesHash(pts),
    },
    trades,
    metrics: computeMetrics(trades.map((x) => x.returnBps)),
  };
  const json = canonicalJson(result);
  return { result, json, sha256: sha256Hex(json) };
}

/** Recomputes the hash of a stored backtest JSON; anyone can run this check. */
export function verifyBacktestJson(json: string, expectedSha256: string): boolean {
  return sha256Hex(canonicalJson(JSON.parse(json))) === expectedSha256 && sha256Hex(json) === expectedSha256;
}
