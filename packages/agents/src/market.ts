/**
 * Market data for a round, from CoinGecko: hourly history (cached per hour),
 * the latest price with CoinGecko's own timestamp, and a live perp snapshot.
 * Perps are context for the model only; no backtest uses perp history, because
 * CoinGecko offers none.
 */
import { fetchHourlySeries, COINGECKO_IDS, type PriceSeries, type Fetcher } from "@tokay/backtest";

export interface LivePrice {
  usd: number;
  time: number;
}

export interface PerpQuote {
  venue: string;
  usd: number;
}

export interface MarketData {
  series(asset: string, now: number): Promise<PriceSeries>;
  latest(asset: string): Promise<LivePrice>;
  perps(asset: string): Promise<PerpQuote[]>;
}

/** Underlying ticker for each tokenized stock, used to find its perps. */
const UNDERLYING: Record<string, string> = { NVDAx: "NVDA", TSLAx: "TSLA" };

export class CoinGeckoMarket implements MarketData {
  private cache = new Map<string, PriceSeries>();
  private perpCache: { at: number; rows: { market: string; symbol: string; price: string }[] } | null = null;
  private base: string;
  private fetcher: Fetcher;

  constructor(private apiKey: string, opts: { baseUrl?: string; fetcher?: Fetcher; days?: number } = {}) {
    if (!apiKey) throw new Error("COINGECKO_PRO_API_KEY is not set");
    this.base = (opts.baseUrl ?? "https://pro-api.coingecko.com/api/v3").replace(/\/$/, "");
    this.fetcher = opts.fetcher ?? ((u, i) => fetch(u, i));
    this.days = opts.days ?? 90;
  }
  private days: number;

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetcher(`${this.base}${path}`, {
      headers: { accept: "application/json", "x-cg-pro-api-key": this.apiKey },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path}`);
    return (await res.json()) as T;
  }

  async series(asset: string, now: number): Promise<PriceSeries> {
    const hour = now - (now % 3600);
    const key = `${asset}:${hour}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const s = await fetchHourlySeries({ asset, to: now, days: this.days, apiKey: this.apiKey, baseUrl: this.base, fetcher: this.fetcher });
    for (const k of this.cache.keys()) if (k.startsWith(`${asset}:`)) this.cache.delete(k);
    this.cache.set(key, s);
    return s;
  }

  async latest(asset: string): Promise<LivePrice> {
    const id = COINGECKO_IDS[asset];
    const j = await this.get<Record<string, { usd?: number; last_updated_at?: number }>>(
      `/simple/price?ids=${id}&vs_currencies=usd&include_last_updated_at=true&precision=full`,
    );
    const r = j[id];
    if (!r || typeof r.usd !== "number" || typeof r.last_updated_at !== "number") throw new Error(`No CoinGecko price for ${id}`);
    return { usd: r.usd, time: r.last_updated_at };
  }

  async perps(asset: string): Promise<PerpQuote[]> {
    const now = Date.now();
    if (!this.perpCache || now - this.perpCache.at > 60_000) {
      this.perpCache = { at: now, rows: await this.get("/derivatives") };
    }
    const u = UNDERLYING[asset];
    return this.perpCache.rows
      .filter((r) => new RegExp(`(^|[^A-Z])${u}([^A-Z]|$)`).test((r.symbol ?? "").toUpperCase()))
      .map((r) => ({ venue: r.market, usd: Number(r.price) }))
      .filter((q) => Number.isFinite(q.usd) && q.usd > 0)
      .slice(0, 4);
  }
}
