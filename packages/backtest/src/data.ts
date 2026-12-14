/**
 * CoinGecko history for backtests. A range of up to 90 days returns hourly
 * points (checked against the live API, Dec 2026); longer ranges return daily
 * points, so backtests ask for at most 90 days.
 */
import type { PriceSeries } from "./engine.js";

/** Must match packages/research/src/universe.ts (a test checks this). */
export const COINGECKO_IDS: Record<string, string> = {
  NVDAx: "nvidia-xstock",
  TSLAx: "tesla-xstock",
  AAPLx: "apple-xstock",
  AMZNx: "amazon-xstock",
  METAx: "meta-xstock",
  GOOGLx: "alphabet-xstock",
  AMDx: "amd-xstock",
  COINx: "coinbase-xstock",
  HOODx: "robinhood-xstock",
  CRCLx: "circle-xstock",
  MSTRx: "microstrategy-xstock",
  SPYx: "sp500-xstock",
  QQQx: "nasdaq-xstock",
  GLDx: "gold-xstock",
  SOL: "solana",
  BTC: "bitcoin",
  ETH: "ethereum",
};

export const MAX_HOURLY_DAYS = 90;

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export async function fetchHourlySeries(opts: {
  asset: string;
  to: number;
  days: number;
  apiKey: string;
  baseUrl?: string;
  fetcher?: Fetcher;
}): Promise<PriceSeries> {
  const id = COINGECKO_IDS[opts.asset];
  if (!id) throw new Error(`No CoinGecko id for ${opts.asset}`);
  if (!opts.apiKey) throw new Error("COINGECKO_PRO_API_KEY is not set");
  if (opts.days < 1 || opts.days > MAX_HOURLY_DAYS) throw new Error(`days must be 1-${MAX_HOURLY_DAYS} for hourly data`);
  // Align to the hour so the same request (and hash) can be reproduced later.
  const to = opts.to - (opts.to % 3600);
  const from = to - opts.days * 86_400;
  const endpoint = `/coins/${id}/market_chart/range?vs_currency=usd&from=${from}&to=${to}&precision=full`;
  const base = (opts.baseUrl ?? "https://pro-api.coingecko.com/api/v3").replace(/\/$/, "");
  const res = await (opts.fetcher ?? ((u, i) => fetch(u, i)))(`${base}${endpoint}`, {
    headers: { accept: "application/json", "x-cg-pro-api-key": opts.apiKey },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${endpoint}`);
  const j = (await res.json()) as { prices?: [number, number][] };
  const points = (j.prices ?? [])
    .map(([ms, p]) => ({ t: Math.floor(ms / 1000), p }))
    .filter((x) => Number.isFinite(x.p) && x.p > 0)
    .sort((a, b) => a.t - b.t);
  if (points.length < 24) throw new Error(`Too little history for ${id}: ${points.length} points`);
  return { asset: opts.asset, coingeckoId: id, endpoint, from, to, points };
}
