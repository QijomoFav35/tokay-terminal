import { RWA_MINTS_SET, STABLE_OR_SOL_MINTS } from "./rwa-registry.js";
import type {
  ApiCitation,
  OhlcvCandle,
  WalletBalanceItem,
  WalletPnlSummary,
  WalletTradeItem,
} from "./types.js";

export interface CoinGeckoClientConfig {
  apiKey?: string;
  baseUrl?: string;
  cacheTtlMs?: number;
}

export interface RwaListItem {
  id: string;
  symbol: string;
  name: string;
  category?: string;
}

export interface RwaMarketItem {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  market_cap?: number;
  total_volume?: number;
  price_change_percentage_24h?: number;
  last_updated?: string;
}

export interface RwaTickerItem {
  base: string;
  target: string;
  market?: { name?: string; identifier?: string };
  last: number;
  volume?: number;
  converted_last?: { usd?: number };
  converted_volume?: { usd?: number };
  bid_ask_spread_percentage?: number;
  trust_score?: string;
  is_stale?: boolean;
  token_info_url?: string;
}

export interface DerivativeUnderlyingItem {
  id: string;
  symbol: string;
  name: string;
  underlying_type: "rwa" | "coin" | string;
  current_price: number;
  price_change_percentage_24h: number;
  open_interest: number;
  open_interest_change_percentage_1h?: number;
  open_interest_change_percentage_24h?: number;
  funding_rate: number | null;
  total_volume: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const GECKOTERMINAL_PUBLIC_BASE = "https://api.geckoterminal.com/api/v2";

function toNum(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function parseTimestampSec(v: unknown): number {
  if (typeof v === "number") {
    return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v);
  }
  if (typeof v === "string") {
    const asNum = Number(v);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum > 1e12 ? Math.floor(asNum / 1000) : Math.floor(asNum);
    }
    const parsed = Date.parse(v);
    if (!Number.isNaN(parsed)) return Math.floor(parsed / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

/**
 * Strongly-typed CoinGecko Analyst / Pro API client with TTL caching,
 * Solana Onchain Wallet Data (Dec 2026), RWA Markets/Charts, Derivatives Underlyings,
 * and automatic citation provenance recording.
 */
export class CoinGeckoClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly cacheTtlMs: number;
  private readonly cache = new Map<string, CacheEntry<unknown>>();

  constructor(config: CoinGeckoClientConfig = {}) {
    this.apiKey = (
      config.apiKey ??
      process.env.COINGECKO_PRO_API_KEY ??
      ""
    ).trim();
    this.baseUrl = (
      config.baseUrl ??
      process.env.COINGECKO_API_BASE_URL ??
      DEFAULT_PRO_BASE
    ).replace(/\/$/, "");
    this.cacheTtlMs = config.cacheTtlMs ?? 30_000;
  }

  get hasProKey(): boolean {
    return Boolean(this.apiKey && !this.apiKey.includes("YOUR-ANALYST-KEY"));
  }

  private async fetchJson<T>(
    path: string,
    ttlMs = this.cacheTtlMs,
    useGeckoTerminalPublic = false
  ): Promise<{ data: T; citation: ApiCitation }> {
    const base = useGeckoTerminalPublic ? GECKOTERMINAL_PUBLIC_BASE : this.baseUrl;
    const url = `${base}${path}`;
    const cacheKey = `${useGeckoTerminalPublic ? "gt" : "cg"}:${url}`;

    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return {
        data: cached.value as T,
        citation: {
          source: useGeckoTerminalPublic ? "geckoterminal_public" : "coingecko_pro",
          endpoint: path,
          fetchedAt: new Date(now).toISOString(),
        },
      };
    }

    const headers: Record<string, string> = {
      Accept: useGeckoTerminalPublic
        ? "application/json;version=20230203"
        : "application/json",
    };
    if (!useGeckoTerminalPublic && this.hasProKey) {
      headers["x-cg-pro-api-key"] = this.apiKey;
    }

    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      const bodyPreview = await res.text().catch(() => "");
      throw new Error(
        `CoinGecko API ${res.status} on ${path}: ${bodyPreview.slice(0, 220)}`
      );
    }

    const json = (await res.json()) as T;
    this.cache.set(cacheKey, { value: json, expiresAt: now + ttlMs });

    return {
      data: json,
      citation: {
        source: useGeckoTerminalPublic ? "geckoterminal_public" : "coingecko_pro",
        endpoint: path,
        fetchedAt: new Date(now).toISOString(),
      },
    };
  }

  /**
   * CoinGecko Dec 2026 Solana Wallet Balances Endpoint
   * GET /onchain/wallets/{address}/balances?networks=solana
   */
  async getSolanaWalletBalances(walletAddress: string): Promise<{
    balances: WalletBalanceItem[];
    citation: ApiCitation;
  }> {
    const path = `/onchain/wallets/${encodeURIComponent(walletAddress)}/balances?networks=solana`;
    const { data, citation } = await this.fetchJson<Record<string, unknown>>(path, 25_000);

    const dataObj = data.data as Record<string, unknown> | undefined;
    const dataAttrs = dataObj?.attributes as Record<string, unknown> | undefined;
    const rawItems = Array.isArray(dataAttrs?.balances)
      ? (dataAttrs.balances as Array<Record<string, unknown>>)
      : extractList(data);
    const balances: WalletBalanceItem[] = [];

    for (const item of rawItems) {
      const attrs = (item.attributes as Record<string, unknown> | undefined) ?? item;
      const mint = String(
        attrs.token_address ??
          attrs.address ??
          attrs.contract_address ??
          attrs.mint ??
          ""
      ).trim();
      if (!mint) continue;

      const symbol = String(
        attrs.symbol ?? attrs.token_symbol ?? mint.slice(0, 5)
      ).trim();
      const name = String(attrs.name ?? attrs.token_name ?? symbol).trim();
      const balance = toNum(
        attrs.balance ?? attrs.amount ?? attrs.quantity ?? attrs.ui_amount,
        0
      );
      const priceUsd = toNum(
        attrs.price_usd ?? attrs.token_price_usd ?? attrs.price,
        0
      );
      const valueUsd = toNum(
        attrs.value_usd ?? attrs.balance_usd ?? attrs.usd_value,
        balance * priceUsd
      );

      balances.push({
        mint,
        symbol,
        name,
        balance,
        priceUsd,
        valueUsd,
        priceChange24hPct: toNullableNum(
          attrs.h24_price_change_percentage ??
            attrs.price_change_percentage_24h ??
            attrs.price_change_24h
        ),
        liquidityUsd: toNullableNum(
          attrs.liquidity_usd ?? attrs.reserve_in_usd
        ),
        poolAddress: attrs.pool_address ? String(attrs.pool_address) : null,
        logoUrl: attrs.image_url
          ? String(attrs.image_url)
          : attrs.logo_url
            ? String(attrs.logo_url)
            : null,
        isRwa: RWA_MINTS_SET.has(mint),
        isStableOrSol: STABLE_OR_SOL_MINTS.has(mint),
      });
    }

    balances.sort((a, b) => b.valueUsd - a.valueUsd);
    return { balances, citation };
  }

  /**
   * CoinGecko Dec 2026 Solana Wallet Trades Endpoint
   * GET /onchain/networks/solana/wallets/{address}/trades
   */
  async getSolanaWalletTrades(walletAddress: string): Promise<{
    trades: WalletTradeItem[];
    citation: ApiCitation;
  }> {
    const path = `/onchain/networks/solana/wallets/${encodeURIComponent(walletAddress)}/trades`;
    const { data, citation } = await this.fetchJson<Record<string, unknown>>(path, 30_000);

    const rawItems = extractList(data);
    const trades: WalletTradeItem[] = [];

    for (const item of rawItems) {
      const attrs = (item.attributes as Record<string, unknown> | undefined) ?? item;
      const kindRaw = String(
        attrs.kind ?? attrs.side ?? attrs.trade_type ?? attrs.type ?? ""
      ).toLowerCase();

      const fromMint = String(attrs.from_token_address ?? "").trim();
      const toMint = String(attrs.to_token_address ?? "").trim();
      const tokenMint = String(
        attrs.token_address ??
          attrs.base_token_address ??
          (kindRaw === "sell" ? fromMint : toMint) ??
          ""
      ).trim();

      if (!tokenMint) continue;

      const side: "buy" | "sell" =
        kindRaw.includes("sell")
          ? "sell"
          : kindRaw.includes("buy")
            ? "buy"
            : STABLE_OR_SOL_MINTS.has(toMint) && !STABLE_OR_SOL_MINTS.has(fromMint)
              ? "sell"
              : "buy";

      const effectiveMint =
        side === "sell" && fromMint && !STABLE_OR_SOL_MINTS.has(fromMint)
          ? fromMint
          : side === "buy" && toMint && !STABLE_OR_SOL_MINTS.has(toMint)
            ? toMint
            : tokenMint;

      const tokenAmount = toNum(
        side === "sell"
          ? attrs.from_token_amount ?? attrs.token_amount ?? attrs.amount
          : attrs.to_token_amount ?? attrs.token_amount ?? attrs.amount,
        0
      );
      const volumeUsd = toNum(
        attrs.volume_in_usd ?? attrs.volume_usd ?? attrs.usd_value,
        0
      );
      const priceUsd = toNum(
        side === "sell"
          ? attrs.price_from_in_usd ?? attrs.price_usd ?? attrs.token_price_usd
          : attrs.price_to_in_usd ?? attrs.price_usd ?? attrs.token_price_usd,
        tokenAmount > 0 && volumeUsd > 0 ? volumeUsd / tokenAmount : 0
      );

      trades.push({
        txHash: String(
          attrs.tx_hash ?? attrs.signature ?? item.id ?? `${effectiveMint}-${trades.length}`
        ),
        timestamp: parseTimestampSec(
          attrs.block_timestamp ?? attrs.timestamp ?? attrs.created_at
        ),
        side,
        tokenMint: effectiveMint,
        tokenSymbol: String(
          attrs.token_symbol ??
            (side === "sell" ? attrs.from_token_symbol : attrs.to_token_symbol) ??
            effectiveMint.slice(0, 5)
        ),
        tokenAmount,
        priceUsd,
        volumeUsd: volumeUsd || tokenAmount * priceUsd,
        poolAddress: attrs.pool_address ? String(attrs.pool_address) : null,
        dex: attrs.pool_dex ? String(attrs.pool_dex) : attrs.dex ? String(attrs.dex) : null,
      });
    }

    trades.sort((a, b) => a.timestamp - b.timestamp);
    return { trades, citation };
  }

  /**
   * CoinGecko Dec 2026 Solana Wallet PnL Endpoint
   * GET /onchain/wallets/{address}/pnl?networks=solana
   */
  async getSolanaWalletPnl(walletAddress: string): Promise<{
    pnl: WalletPnlSummary;
    citation: ApiCitation;
  }> {
    const path = `/onchain/wallets/${encodeURIComponent(walletAddress)}/pnl?networks=solana`;
    const { data, citation } = await this.fetchJson<Record<string, unknown>>(path, 30_000);

    const root =
      (data.data as Record<string, unknown> | undefined) ?? data;
    const attrs =
      (root.attributes as Record<string, unknown> | undefined) ?? root;

    const rawTokens = Array.isArray(attrs.token_stats)
      ? (attrs.token_stats as Array<Record<string, unknown>>)
      : Array.isArray(attrs.tokens)
        ? (attrs.tokens as Array<Record<string, unknown>>)
        : Array.isArray(attrs.positions)
          ? (attrs.positions as Array<Record<string, unknown>>)
          : [];

    const tokenPnl = rawTokens.map((t) => ({
      mint: String(t.address ?? t.token_address ?? t.mint ?? ""),
      symbol: String(t.symbol ?? t.token_symbol ?? "TOKEN"),
      realizedPnlUsd: toNum(t.realized_pnl_usd ?? t.realized_pnl, 0),
      unrealizedPnlUsd: toNum(t.unrealized_pnl_usd ?? t.unrealized_pnl, 0),
      avgBuyPriceUsd: toNullableNum(t.average_buy_price_usd ?? t.avg_buy_price_usd ?? t.average_buy_price),
      currentPriceUsd: toNullableNum(t.current_price_usd ?? t.price_usd),
      holdingAmount: toNum(t.holding_amount ?? t.balance ?? t.quantity, 0),
      holdingValueUsd: toNum(t.holding_value_usd ?? t.value_usd, 0),
    }));

    const realizedPnlUsd = toNum(
      attrs.realized_pnl_usd ?? attrs.total_realized_pnl_usd,
      tokenPnl.reduce((s, t) => s + t.realizedPnlUsd, 0)
    );
    const unrealizedPnlUsd = toNum(
      attrs.unrealized_pnl_usd ?? attrs.total_unrealized_pnl_usd,
      tokenPnl.reduce((s, t) => s + t.unrealizedPnlUsd, 0)
    );

    return {
      pnl: {
        wallet: walletAddress,
        realizedPnlUsd,
        unrealizedPnlUsd,
        totalPnlUsd: toNum(
          attrs.total_pnl_usd,
          realizedPnlUsd + unrealizedPnlUsd
        ),
        winRatePct: toNullableNum(attrs.win_rate ?? attrs.win_rate_percentage),
        totalTrades: toNum(attrs.total_trades ?? attrs.trades_count, 0),
        tokenPnl,
      },
      citation,
    };
  }

  /**
   * Fetch top Solana DEX pools for a token mint (for liquidity verification & OHLCV pool discovery).
   */
  async getSolanaTokenPools(tokenAddress: string): Promise<{
    pools: Array<{
      poolAddress: string;
      name: string;
      priceUsd: number;
      liquidityUsd: number;
      volume24hUsd: number;
      dex: string;
    }>;
    citation: ApiCitation;
  }> {
    const proPath = `/onchain/networks/solana/tokens/${encodeURIComponent(tokenAddress)}/pools`;
    const usePublic = !this.hasProKey;
    const path = usePublic
      ? `/networks/solana/tokens/${encodeURIComponent(tokenAddress)}/pools`
      : proPath;

    const { data, citation } = await this.fetchJson<Record<string, unknown>>(
      path,
      60_000,
      usePublic
    );

    const rawItems = extractList(data);
    const pools = rawItems.map((item) => {
      const attrs = (item.attributes as Record<string, unknown> | undefined) ?? item;
      const volObj = attrs.volume_usd as Record<string, unknown> | undefined;
      const rel = item.relationships as Record<string, { data?: { id?: string } }> | undefined;
      return {
        poolAddress: String(attrs.address ?? item.id ?? "").replace(/^solana_/, ""),
        name: String(attrs.name ?? ""),
        priceUsd: toNum(attrs.base_token_price_usd ?? attrs.token_price_usd, 0),
        liquidityUsd: toNum(attrs.reserve_in_usd, 0),
        volume24hUsd: toNum(volObj?.h24 ?? attrs.volume_24h_usd, 0),
        dex: String(rel?.dex?.data?.id ?? attrs.dex ?? "solana-dex"),
      };
    });

    pools.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
    return { pools, citation };
  }

  /**
   * Fetch pool OHLCV candles on Solana for path-dependent MFE & wick filtering.
   */
  async getSolanaPoolOhlcv(
    poolAddress: string,
    timeframe: "day" | "hour" | "minute" = "hour",
    aggregate = 1,
    limit = 168
  ): Promise<{ candles: OhlcvCandle[]; citation: ApiCitation }> {
    const usePublic = !this.hasProKey;
    const prefix = usePublic ? "" : "/onchain";
    const path = `${prefix}/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}`;

    const { data, citation } = await this.fetchJson<Record<string, unknown>>(
      path,
      60_000,
      usePublic
    );

    const dataObj = data.data as Record<string, unknown> | undefined;
    const attrs = (dataObj?.attributes as Record<string, unknown> | undefined) ?? data;
    const ohlcvList = Array.isArray(attrs.ohlcv_list)
      ? (attrs.ohlcv_list as Array<number[]>)
      : [];

    const candles: OhlcvCandle[] = ohlcvList
      .filter((row) => Array.isArray(row) && row.length >= 6)
      .map((row) => ({
        timestamp: parseTimestampSec(row[0]),
        open: toNum(row[1]),
        high: toNum(row[2]),
        low: toNum(row[3]),
        close: toNum(row[4]),
        volumeUsd: toNum(row[5]),
      }))
      .sort((a, b) => a.timestamp - b.timestamp);

    return { candles, citation };
  }

  /**
   * CoinGecko RWA API: GET /rwas/list
   */
  async getRwaList(): Promise<{ rwas: RwaListItem[]; citation: ApiCitation }> {
    const { data, citation } = await this.fetchJson<RwaListItem[]>(
      "/rwas/list",
      300_000
    );
    return { rwas: Array.isArray(data) ? data : [], citation };
  }

  /**
   * CoinGecko RWA API: GET /rwas/markets
   */
  async getRwaMarkets(): Promise<{
    markets: RwaMarketItem[];
    citation: ApiCitation;
  }> {
    const { data, citation } = await this.fetchJson<
      Array<
        RwaMarketItem & {
          tokenized_market_data?: {
            current_price?: number;
            market_cap?: number;
            total_volume?: number;
            price_change_percentage_24h?: number;
            last_updated?: string;
          };
        }
      >
    >("/rwas/markets?vs_currency=usd&per_page=100", 45_000);

    const markets: RwaMarketItem[] = Array.isArray(data)
      ? data.map((item) => {
          const tmd = item.tokenized_market_data;
          return {
            id: item.id,
            symbol: item.symbol,
            name: item.name,
            current_price: toNum(tmd?.current_price ?? item.current_price, 0),
            market_cap: toNum(tmd?.market_cap ?? item.market_cap, 0),
            total_volume: toNum(tmd?.total_volume ?? item.total_volume, 0),
            price_change_percentage_24h: toNum(
              tmd?.price_change_percentage_24h ?? item.price_change_percentage_24h,
              0
            ),
            last_updated: tmd?.last_updated ?? item.last_updated,
          };
        })
      : [];

    return { markets, citation };
  }

  /**
   * CoinGecko RWA API: GET /rwas/{id}/tickers
   */
  async getRwaTickers(rwaId: string): Promise<{
    tickers: RwaTickerItem[];
    citation: ApiCitation;
  }> {
    const { data, citation } = await this.fetchJson<
      { tickers?: RwaTickerItem[] } | RwaTickerItem[]
    >(`/rwas/${encodeURIComponent(rwaId)}/tickers`, 30_000);

    const tickers = Array.isArray(data)
      ? data
      : Array.isArray(data.tickers)
        ? data.tickers
        : [];
    return { tickers, citation };
  }

  /**
   * CoinGecko RWA API: GET /rwas/{id}/market_chart
   */
  async getRwaMarketChart(
    rwaId: string,
    days = 90
  ): Promise<{ prices: Array<[number, number]>; citation: ApiCitation }> {
    const { data, citation } = await this.fetchJson<{
      prices?: Array<[number, number]>;
    }>(`/rwas/${encodeURIComponent(rwaId)}/market_chart?vs_currency=usd&days=${days}`, 120_000);

    return {
      prices: Array.isArray(data.prices) ? data.prices : [],
      citation,
    };
  }

  /**
   * CoinGecko Derivatives Underlyings List (ID Map) filtered to RWAs
   * GET /derivatives/underlyings/list?underlying_type=rwa
   */
  async getDerivativeRwaUnderlyingsList(): Promise<{
    underlyings: Array<{ id: string; symbol: string; name: string; underlying_type: string }>;
    citation: ApiCitation;
  }> {
    const { data, citation } = await this.fetchJson<
      Array<{ id: string; symbol: string; name: string; underlying_type: string }>
    >("/derivatives/underlyings/list?underlying_type=rwa", 300_000);

    return { underlyings: Array.isArray(data) ? data : [], citation };
  }

  /**
   * CoinGecko Derivatives Underlyings with Live Perp OI, Volume, Funding & Price
   * GET /derivatives/underlyings?rwa_ids=...
   */
  async getDerivativeUnderlyings(
    rwaIds: string[],
    coinIds: string[] = []
  ): Promise<{
    underlyings: DerivativeUnderlyingItem[];
    citation: ApiCitation;
  }> {
    const params = new URLSearchParams();
    if (rwaIds.length > 0) params.set("rwa_ids", rwaIds.join(","));
    if (coinIds.length > 0) params.set("coin_ids", coinIds.join(","));
    const path = `/derivatives/underlyings?${params.toString()}`;

    const { data, citation } = await this.fetchJson<DerivativeUnderlyingItem[]>(
      path,
      20_000
    );
    return { underlyings: Array.isArray(data) ? data : [], citation };
  }

  /**
   * Fetch live trending or newly launched Solana DEX pools from CoinGecko Analyst Onchain API.
   * Powers Primitive 1 (Flatline Survival Markets) and Primitive 2 (Live 24/7 Agent Arena).
   */
  async getSolanaPoolsFeed(
    kind: "trending_pools" | "new_pools" = "trending_pools",
    limit = 10
  ): Promise<{
    pools: Array<{
      poolAddress: string;
      name: string;
      baseSymbol: string;
      baseMint: string;
      dex: string;
      priceUsd: number;
      priceChange1hPct: number;
      priceChange24hPct: number;
      liquidityUsd: number;
      volume24hUsd: number;
      buys24h: number;
      sells24h: number;
      poolCreatedAt: string | null;
      fdvUsd: number | null;
    }>;
    citation: ApiCitation;
  }> {
    const usePublic = !this.hasProKey;
    const prefix = usePublic ? "" : "/onchain";
    const path = `${prefix}/networks/solana/${kind}?include=base_token,dex`;

    const { data, citation } = await this.fetchJson<Record<string, unknown>>(
      path,
      25_000,
      usePublic
    );

    const rawItems = extractList(data);
    const included = Array.isArray(data.included)
      ? (data.included as Array<Record<string, unknown>>)
      : [];
    const includedById = new Map<string, Record<string, unknown>>();
    for (const inc of included) {
      if (inc.id) includedById.set(String(inc.id), inc);
    }

    const pools = rawItems.slice(0, limit).map((item) => {
      const attrs = (item.attributes as Record<string, unknown> | undefined) ?? item;
      const rel = item.relationships as
        | Record<string, { data?: { id?: string } }>
        | undefined;
      const baseTokenId = rel?.base_token?.data?.id ?? "";
      const baseTokenInc = includedById.get(baseTokenId);
      const baseTokenAttrs = baseTokenInc?.attributes as
        | Record<string, unknown>
        | undefined;

      const name = String(attrs.name ?? "SOL / TOKEN");
      const baseSymbol = String(
        baseTokenAttrs?.symbol ?? name.split("/")[0]?.trim() ?? "TOKEN"
      );
      const baseMint = String(
        baseTokenAttrs?.address ?? baseTokenId.replace(/^solana_/, "")
      );

      const priceChanges = attrs.price_change_percentage as
        | Record<string, unknown>
        | undefined;
      const volumes = attrs.volume_usd as Record<string, unknown> | undefined;
      const txns = attrs.transactions as
        | Record<string, { buys?: number; sells?: number }>
        | undefined;

      return {
        poolAddress: String(attrs.address ?? item.id ?? "").replace(/^solana_/, ""),
        name,
        baseSymbol,
        baseMint,
        dex: String(rel?.dex?.data?.id ?? "solana-dex"),
        priceUsd: toNum(attrs.base_token_price_usd, 0),
        priceChange1hPct: toNum(priceChanges?.h1, 0),
        priceChange24hPct: toNum(priceChanges?.h24, 0),
        liquidityUsd: toNum(attrs.reserve_in_usd, 0),
        volume24hUsd: toNum(volumes?.h24, 0),
        buys24h: toNum(txns?.h24?.buys, 0),
        sells24h: toNum(txns?.h24?.sells, 0),
        poolCreatedAt: attrs.pool_created_at ? String(attrs.pool_created_at) : null,
        fdvUsd: toNullableNum(attrs.fdv_usd),
      };
    });

    return { pools, citation };
  }

  /**
   * CoinGecko Dec 11, 2026 Megafilter Endpoint
   * GET /coins/megafilter — screen 20,000+ coins & Solana/RWA tokens with multi-factor filters in 1 call.
   */
  async getCoinsMegafilter(params: {
    category?: string;
    platform?: string;
    minVolume24hUsd?: number;
    minMarketCapUsd?: number;
    sort?: string;
    perPage?: number;
  } = {}): Promise<{
    coins: Array<{
      id: string;
      symbol: string;
      name: string;
      currentPriceUsd: number;
      marketCapUsd: number;
      volume24hUsd: number;
      priceChange24hPct: number | null;
      image: string | null;
    }>;
    citation: ApiCitation;
  }> {
    const qs = new URLSearchParams();
    qs.set("vs_currency", "usd");
    if (params.category) qs.set("category", params.category);
    if (params.platform) qs.set("platform", params.platform);
    if (params.minVolume24hUsd) qs.set("volume_24h_min", String(params.minVolume24hUsd));
    if (params.minMarketCapUsd) qs.set("market_cap_min", String(params.minMarketCapUsd));
    if (params.sort) qs.set("sort", params.sort);
    qs.set("per_page", String(params.perPage ?? 20));

    const path = `/coins/megafilter?${qs.toString()}`;
    const { data, citation } = await this.fetchJson<
      Record<string, unknown> | Array<Record<string, unknown>>
    >(path, 45_000);

    const list = Array.isArray(data) ? data : extractList(data);
    const coins = list.map((item) => {
      const attrs = (item.attributes as Record<string, unknown> | undefined) ?? item;
      return {
        id: String(attrs.id ?? item.id ?? ""),
        symbol: String(attrs.symbol ?? "").toUpperCase(),
        name: String(attrs.name ?? ""),
        currentPriceUsd: toNum(attrs.current_price ?? attrs.price_usd, 0),
        marketCapUsd: toNum(attrs.market_cap ?? attrs.market_cap_usd, 0),
        volume24hUsd: toNum(attrs.total_volume ?? attrs.volume_24h_usd, 0),
        priceChange24hPct: toNullableNum(
          attrs.price_change_percentage_24h ?? attrs.price_change_24h_percentage
        ),
        image: attrs.image ? String(attrs.image) : null,
      };
    });

    return { coins, citation };
  }

  /**
   * Fallback standard CoinGecko simple price for coins (e.g., tether-gold, solana)
   */
  async getSimplePrices(coinIds: string[]): Promise<{
    prices: Record<string, { usd?: number; usd_24h_change?: number }>;
    citation: ApiCitation;
  }> {
    const path = `/simple/price?ids=${encodeURIComponent(coinIds.join(","))}&vs_currencies=usd&include_24hr_change=true`;
    const { data, citation } = await this.fetchJson<
      Record<string, { usd?: number; usd_24h_change?: number }>
    >(path, 30_000);
    return { prices: data ?? {}, citation };
  }
}

function extractList(payload: Record<string, unknown>): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload as Array<Record<string, unknown>>;
  if (Array.isArray(payload.data)) {
    return payload.data as Array<Record<string, unknown>>;
  }
  const dataObj = payload.data as Record<string, unknown> | undefined;
  if (dataObj && Array.isArray(dataObj.items)) {
    return dataObj.items as Array<Record<string, unknown>>;
  }
  if (dataObj && Array.isArray(dataObj.balances)) {
    return dataObj.balances as Array<Record<string, unknown>>;
  }
  if (dataObj && Array.isArray(dataObj.trades)) {
    return dataObj.trades as Array<Record<string, unknown>>;
  }
  return [];
}
