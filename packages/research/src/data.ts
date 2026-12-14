/**
 * Evidence from CoinGecko for one market: daily OHLC (180 days), hourly OHLC
 * (31 days, the longest hourly OHLC range), the live price with CoinGecko's own
 * timestamp and 24h stats, and live perp quotes for stocks. Every piece keeps
 * the endpoint it came from and when it was fetched.
 */
import type { Candle } from "./indicators.js";
import type { Market } from "./universe.js";

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface Sourced<T> {
  data: T;
  endpoint: string;
  fetchedAt: number;
}

export interface Evidence {
  market: Market;
  daily: Sourced<Candle[]>;
  hourly: Sourced<Candle[]>;
  quote: Sourced<{ usd: number; time: number; change24hPct: number | null; volume24hUsd: number | null }>;
  perps: Sourced<{ venue: string; symbol: string; usd: number; fundingRate: number | null }[]> | null;
}

export class CoinGeckoEvidence {
  private base: string;
  private fetcher: Fetcher;
  private cache = new Map<string, { at: number; v: unknown }>();

  constructor(private apiKey: string, opts: { baseUrl?: string; fetcher?: Fetcher } = {}) {
    if (!apiKey) throw new Error("COINGECKO_PRO_API_KEY is not set");
    this.base = (opts.baseUrl ?? "https://pro-api.coingecko.com/api/v3").replace(/\/$/, "");
    this.fetcher = opts.fetcher ?? ((u, i) => fetch(u, i));
  }

  /** GET with a per-endpoint cache; ttl in seconds. */
  private async get<T>(path: string, ttl: number): Promise<Sourced<T>> {
    const hit = this.cache.get(path);
    const now = Math.floor(Date.now() / 1000);
    if (hit && now - hit.at < ttl) return { data: hit.v as T, endpoint: path, fetchedAt: hit.at };
    const res = await this.fetcher(`${this.base}${path}`, {
      headers: { accept: "application/json", "x-cg-pro-api-key": this.apiKey },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path.split("?")[0]}`);
    const v = (await res.json()) as T;
    this.cache.set(path, { at: now, v });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
    return { data: v, endpoint: path, fetchedAt: now };
  }

  private async ohlc(id: string, days: number, interval: "daily" | "hourly", ttl: number): Promise<Sourced<Candle[]>> {
    const step = interval === "daily" ? 86_400 : 3600;
    const now = Math.floor(Date.now() / 1000);
    const to = now - (now % step);
    const path = `/coins/${id}/ohlc/range?vs_currency=usd&from=${to - days * 86_400}&to=${to}&interval=${interval}`;
    const r = await this.get<[number, number, number, number, number][]>(path, ttl);
    const candles = (Array.isArray(r.data) ? r.data : [])
      .map(([ms, o, h, l, c]) => ({ t: Math.floor(ms / 1000), o, h, l, c }))
      .filter((x) => [x.o, x.h, x.l, x.c].every((v) => Number.isFinite(v) && v > 0))
      .sort((a, b) => a.t - b.t);
    return { ...r, data: candles };
  }

  async evidence(m: Market): Promise<Evidence> {
    const id = m.coingeckoId;
    const [daily, hourly, q] = await Promise.all([
      this.ohlc(id, 180, "daily", 3600),
      this.ohlc(id, 31, "hourly", 600),
      this.get<Record<string, { usd?: number; last_updated_at?: number; usd_24h_change?: number; usd_24h_vol?: number }>>(
        `/simple/price?ids=${id}&vs_currencies=usd&include_last_updated_at=true&include_24hr_change=true&include_24hr_vol=true&precision=full`, 30,
      ),
    ]);
    const row = q.data[id];
    if (!row || typeof row.usd !== "number" || typeof row.last_updated_at !== "number") throw new Error(`CoinGecko has no live price for ${id}`);
    const quote = {
      ...q,
      data: { usd: row.usd, time: row.last_updated_at, change24hPct: row.usd_24h_change ?? null, volume24hUsd: row.usd_24h_vol ?? null },
    };
    let perps: Evidence["perps"] = null;
    if (m.kind === "stock" && m.underlying) {
      try {
        const d = await this.get<{ market: string; symbol: string; price: string; funding_rate: number | null }[]>("/derivatives", 60);
        const re = new RegExp(`(^|[^A-Z])${m.underlying}([^A-Z]|$)`);
        perps = {
          ...d,
          data: d.data
            .filter((r) => re.test((r.symbol ?? "").toUpperCase()))
            .map((r) => ({ venue: r.market, symbol: r.symbol, usd: Number(r.price), fundingRate: r.funding_rate ?? null }))
            .filter((r) => Number.isFinite(r.usd) && r.usd > 0)
            .slice(0, 5),
        };
      } catch {
        perps = null;
      }
    }
    return { market: m, daily, hourly, quote, perps };
  }
}
