/**
 * Price signer: fetches a CoinGecko price and signs (arena, asset, price, time).
 *
 * It signs only prices it fetched itself, and it keeps a log line for each
 * signature naming the CoinGecko endpoint and the price's own timestamp, so
 * anyone can refetch the same endpoint and recheck the signed number.
 */
import { PublicKey } from "@solana/web3.js";
import { signPrice, toPriceUnits, type SignedPrice } from "./index.js";

/** Arena asset symbol -> CoinGecko coin id (checked on coingecko.com, Dec 2026). */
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

export interface PricePoint {
  usd: number;
  /** unix seconds of the price itself, as CoinGecko reports it */
  time: number;
  endpoint: string;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface CoinGeckoPriceSourceConfig {
  apiKey: string;
  baseUrl?: string;
  fetcher?: Fetcher;
}

export interface PriceSource {
  latest(asset: string): Promise<PricePoint>;
  atOrAfter(asset: string, t: number, windowSecs?: number): Promise<PricePoint>;
}

export class CoinGeckoPriceSource implements PriceSource {
  private base: string;
  private fetcher: Fetcher;
  constructor(private cfg: CoinGeckoPriceSourceConfig) {
    if (!cfg.apiKey) throw new Error("COINGECKO_PRO_API_KEY is not set");
    this.base = (cfg.baseUrl ?? "https://pro-api.coingecko.com/api/v3").replace(/\/$/, "");
    this.fetcher = cfg.fetcher ?? ((u, i) => fetch(u, i));
  }

  private async get(path: string): Promise<unknown> {
    const res = await this.fetcher(`${this.base}${path}`, {
      headers: { accept: "application/json", "x-cg-pro-api-key": this.cfg.apiKey },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path}`);
    return res.json();
  }

  private id(asset: string): string {
    const id = COINGECKO_IDS[asset];
    if (!id) throw new Error(`No CoinGecko id for asset ${asset}`);
    return id;
  }

  /** Latest price with CoinGecko's last_updated_at timestamp. */
  async latest(asset: string): Promise<PricePoint> {
    const id = this.id(asset);
    const path = `/simple/price?ids=${id}&vs_currencies=usd&include_last_updated_at=true&precision=full`;
    const j = (await this.get(path)) as Record<string, { usd?: number; last_updated_at?: number }>;
    const row = j[id];
    if (!row || typeof row.usd !== "number" || typeof row.last_updated_at !== "number") {
      throw new Error(`CoinGecko returned no price for ${id}`);
    }
    return { usd: row.usd, time: row.last_updated_at, endpoint: path };
  }

  /**
   * First CoinGecko price point at or after `t`, within `windowSecs`.
   * Used for exit prices: the price at the call's horizon.
   */
  async atOrAfter(asset: string, t: number, windowSecs = 900): Promise<PricePoint> {
    const id = this.id(asset);
    const path = `/coins/${id}/market_chart/range?vs_currency=usd&from=${t}&to=${t + windowSecs}&precision=full`;
    const j = (await this.get(path)) as { prices?: [number, number][] };
    const pts = (j.prices ?? [])
      .map(([ms, usd]) => ({ time: Math.floor(ms / 1000), usd }))
      .filter((p) => p.time >= t && p.time <= t + windowSecs && p.usd > 0)
      .sort((a, b) => a.time - b.time);
    if (!pts.length) throw new Error(`No CoinGecko price for ${id} between ${t} and ${t + windowSecs}`);
    return { ...pts[0], endpoint: path };
  }
}

export interface SignerLogEntry {
  asset: string;
  usd: number;
  priceTime: number;
  endpoint: string;
  signedAt: number;
}

export class PriceSigner {
  readonly publicKey: PublicKey;
  readonly log: SignerLogEntry[] = [];
  constructor(private secret: Uint8Array, private source: PriceSource, private arena: PublicKey) {
    if (secret.length !== 64) throw new Error("Price signer secret must be a 64-byte Ed25519 secret key");
    this.publicKey = new PublicKey(secret.subarray(32));
  }

  private sign(asset: string, p: PricePoint): SignedPrice {
    const sp = signPrice({ arena: this.arena, asset, price: toPriceUnits(p.usd), priceTime: p.time }, this.secret);
    this.log.push({ asset, usd: p.usd, priceTime: p.time, endpoint: p.endpoint, signedAt: Math.floor(Date.now() / 1000) });
    if (this.log.length > 1000) this.log.shift();
    return sp;
  }

  async signLatest(asset: string): Promise<SignedPrice> {
    return this.sign(asset, await this.source.latest(asset));
  }

  async signAtHorizon(asset: string, horizon: number): Promise<SignedPrice> {
    return this.sign(asset, await this.source.atOrAfter(asset, horizon));
  }
}
