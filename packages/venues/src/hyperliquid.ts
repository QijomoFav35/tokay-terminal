/**
 * Hyperliquid adapter, read-only. Public market data and a wallet's positions
 * looked up by its public address through the documented info endpoint. It
 * holds no keys and cannot place, change or cancel orders.
 *
 * Stock perps live on the "xyz" builder-deployed market (xyz:NVDA, ...);
 * crypto perps on the main market. Only instruments that track the same asset
 * as a Tokay market are mapped: xyz:GOLD is a gold perp, not the GLD ETF, so
 * GLDx has no Hyperliquid match, and SPY/QQQ have no direct perp there.
 */

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface VenueInstrument {
  symbol: string; // Tokay market symbol
  venue: "hyperliquid";
  coin: string; // Hyperliquid coin name
  dex: string; // "" = main market
  markPx: number;
  oraclePx: number;
  fundingHourly: number; // fraction per hour
  fundingAprPct: number; // hourly funding x 24 x 365, in percent
  openInterest: number; // in coin units
  dayVolumeUsd: number;
  maxLeverage: number;
}

export interface VenuePosition {
  coin: string;
  symbol: string | null; // Tokay market, when mapped
  size: number; // signed: > 0 long, < 0 short
  entryPx: number;
  positionValueUsd: number;
  unrealizedPnlUsd: number;
  liquidationPx: number | null;
  leverage: number | null;
}

/** Tokay symbol -> Hyperliquid coin. */
export const HL_MAP: Record<string, { coin: string; dex: string }> = {
  NVDAx: { coin: "xyz:NVDA", dex: "xyz" }, TSLAx: { coin: "xyz:TSLA", dex: "xyz" }, AAPLx: { coin: "xyz:AAPL", dex: "xyz" },
  AMZNx: { coin: "xyz:AMZN", dex: "xyz" }, METAx: { coin: "xyz:META", dex: "xyz" }, GOOGLx: { coin: "xyz:GOOGL", dex: "xyz" },
  AMDx: { coin: "xyz:AMD", dex: "xyz" }, COINx: { coin: "xyz:COIN", dex: "xyz" }, HOODx: { coin: "xyz:HOOD", dex: "xyz" },
  CRCLx: { coin: "xyz:CRCL", dex: "xyz" }, MSTRx: { coin: "xyz:MSTR", dex: "xyz" },
  SOL: { coin: "SOL", dex: "" }, BTC: { coin: "BTC", dex: "" }, ETH: { coin: "ETH", dex: "" },
};
const BY_COIN = Object.fromEntries(Object.entries(HL_MAP).map(([s, v]) => [v.coin, s]));

export const isEvmAddress = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a);

export class Hyperliquid {
  private url: string;
  private fetcher: Fetcher;
  private cache = new Map<string, { at: number; v: unknown }>();

  constructor(opts: { url?: string; fetcher?: Fetcher } = {}) {
    this.url = opts.url ?? "https://api.hyperliquid.xyz/info";
    this.fetcher = opts.fetcher ?? ((u, i) => fetch(u, i));
  }

  private async info<T>(body: Record<string, unknown>, ttlMs: number): Promise<T> {
    const key = JSON.stringify(body);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
    const res = await this.fetcher(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: key,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Hyperliquid ${res.status} on ${String(body.type)}`);
    const v = (await res.json()) as T;
    this.cache.set(key, { at: Date.now(), v });
    return v;
  }

  /** Mapped instruments with live mark, oracle, funding, open interest and volume. */
  async instruments(): Promise<VenueInstrument[]> {
    const out: VenueInstrument[] = [];
    for (const dex of ["", "xyz"]) {
      type Ctx = { markPx: string; oraclePx: string; funding: string; openInterest: string; dayNtlVlm: string };
      const [meta, ctxs] = await this.info<[{ universe: { name: string; maxLeverage: number }[] }, Ctx[]]>(
        dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" }, 30_000,
      );
      meta.universe.forEach((u, i) => {
        const symbol = BY_COIN[u.name];
        const c = ctxs[i];
        if (!symbol || !c) return;
        const f = Number(c.funding);
        out.push({
          symbol, venue: "hyperliquid", coin: u.name, dex,
          markPx: Number(c.markPx), oraclePx: Number(c.oraclePx), fundingHourly: f,
          fundingAprPct: Math.round(f * 24 * 365 * 100 * 100) / 100,
          openInterest: Number(c.openInterest), dayVolumeUsd: Math.round(Number(c.dayNtlVlm)), maxLeverage: u.maxLeverage,
        });
      });
    }
    return out;
  }

  /** Best bid/ask and spread for one mapped market. */
  async book(symbol: string): Promise<{ bid: number; ask: number; spreadBps: number } | null> {
    const m = HL_MAP[symbol];
    if (!m) return null;
    const b = await this.info<{ levels: [{ px: string }[], { px: string }[]] }>({ type: "l2Book", coin: m.coin }, 10_000);
    const bid = Number(b.levels?.[0]?.[0]?.px), ask = Number(b.levels?.[1]?.[0]?.px);
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0) return null;
    return { bid, ask, spreadBps: Math.round(((ask - bid) / ((ask + bid) / 2)) * 10_000 * 10) / 10 };
  }

  /** Open positions and account value for a public address, across the main and xyz markets. */
  async account(address: string): Promise<{ address: string; accountValueUsd: number; positions: VenuePosition[] }> {
    if (!isEvmAddress(address)) throw new Error("Hyperliquid addresses are 0x followed by 40 hex characters");
    let value = 0;
    const positions: VenuePosition[] = [];
    for (const dex of ["", "xyz"]) {
      type P = { position: { coin: string; szi: string; entryPx: string; positionValue: string; unrealizedPnl: string; liquidationPx: string | null; leverage?: { value: number } } };
      const s = await this.info<{ marginSummary: { accountValue: string }; assetPositions: P[] }>(
        dex ? { type: "clearinghouseState", user: address, dex } : { type: "clearinghouseState", user: address }, 15_000,
      );
      value += Number(s.marginSummary?.accountValue ?? 0);
      for (const { position: p } of s.assetPositions ?? []) {
        positions.push({
          coin: p.coin, symbol: BY_COIN[p.coin] ?? null, size: Number(p.szi), entryPx: Number(p.entryPx),
          positionValueUsd: Number(p.positionValue), unrealizedPnlUsd: Number(p.unrealizedPnl),
          liquidationPx: p.liquidationPx === null ? null : Number(p.liquidationPx), leverage: p.leverage?.value ?? null,
        });
      }
    }
    return { address, accountValueUsd: Math.round(value * 100) / 100, positions };
  }
}
