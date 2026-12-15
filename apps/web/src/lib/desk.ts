/**
 * Server data for the trade desk. Read-only everywhere:
 *   - CoinGecko: candles, the reference price, and each token's Solana mint and decimals;
 *   - Solana mainnet RPC: the mint account (program, decimals, Token-2022 scaled-UI multiplier);
 *   - Jupiter Swap API v2 /order WITHOUT a taker: a quote only, the response
 *     carries no transaction. (User-signed buys are built separately, in swap.ts.)
 */
import { fallbackFetch, PUBLIC_MAINNET_RPC, rpcUrls } from "@tokay/arena-client";
import { HL_MAP, Hyperliquid } from "@tokay/venues";
import { CoinGeckoEvidence, MARKETS, eligibilityAt, fairValueFrom, type FairValue, directionOf, market, quoteKey, verifyMint, type Candle, type MintCheck, type Research, type RouteQuote } from "@tokay/research";
import { getResearch } from "./research";
import { loadArena } from "./arena";

export const USDC = { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 };
export const JUP = process.env.JUPITER_BASE_URL ?? "https://api.jup.ag/swap/v2";
const RPCS = rpcUrls(process.env.SOLANA_MAINNET_RPC_URL, process.env.SOLANA_MAINNET_RPC_FALLBACK_URLS, PUBLIC_MAINNET_RPC);
const rpcFetch = fallbackFetch(RPCS, (u, i) => fetch(u, { ...i, cache: "no-store", signal: AbortSignal.timeout(12_000) }));
export const CG = "https://pro-api.coingecko.com/api/v3";

/** Which CoinGecko-listed Solana token a spot buy of each crypto market uses. Stocks use their own xStock id. */
const SPOT_TOKEN_ID: Record<string, string> = { SOL: "wrapped-solana", BTC: "coinbase-wrapped-btc", ETH: "ethereum-wormhole" };

let evidence: CoinGeckoEvidence | null = null;
const ev = () => (evidence ??= new CoinGeckoEvidence(process.env.COINGECKO_PRO_API_KEY ?? ""));

const cache = new Map<string, { at: number; v: unknown }>();
export async function cached<T>(key: string, ttlSecs: number, f: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  const now = Date.now() / 1000;
  if (hit && now - hit.at < ttlSecs) return hit.v as T;
  const v = await f();
  cache.set(key, { at: now, v });
  return v;
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(12_000) });
  const body = await r.text();
  if (!r.ok) throw new Error(`${new URL(url).host} returned ${r.status}: ${body.slice(0, 160)}`);
  return JSON.parse(body) as T;
}

// ---------------------------------------------------------------- candles

export interface CandleSet {
  h1: Candle[];
  h4: Candle[];
  d1: Candle[];
  w1: Candle[];
  sources: { endpoint: string; fetchedAt: number; points: number }[];
}

function bucket(cs: Candle[], secs: number, offset = 0): Candle[] {
  const out: Candle[] = [];
  for (const c of cs) {
    const t = Math.floor((c.t - offset) / secs) * secs + offset;
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
    } else out.push({ t, o: c.o, h: c.h, l: c.l, c: c.c });
  }
  return out;
}

// ---------------------------------------------------------------- mint

interface ParsedMint {
  owner: string;
  decimals: number;
  scaled: { multiplier: string; newMultiplier: string; newMultiplierEffectiveTimestamp: number } | null;
}

async function onchainMint(mint: string): Promise<ParsedMint> {
  return cached(`mint:${mint}`, 300, async () => {
    const resp = await rpcFetch(RPCS[0], {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [mint, { encoding: "jsonParsed" }] }),
    });
    if (!resp.ok) throw new Error(`Solana RPC returned ${resp.status}`);
    const r = (await resp.json()) as { result: { value: null | { owner: string; data: { parsed: { info: { decimals: number; extensions?: { extension: string; state: Record<string, unknown> }[] } } } } } };
    const v = r.result.value;
    if (!v) throw new Error(`mint ${mint} not found on Solana mainnet`);
    const info = v.data.parsed.info;
    const ext = info.extensions?.find((e) => e.extension === "scaledUiAmountConfig");
    return {
      owner: v.owner, decimals: info.decimals,
      scaled: ext ? { multiplier: String(ext.state.multiplier), newMultiplier: String(ext.state.newMultiplier), newMultiplierEffectiveTimestamp: Number(ext.state.newMultiplierEffectiveTimestamp) } : null,
    };
  });
}

export async function mintCheck(symbol: string): Promise<MintCheck | { error: string }> {
  const m = market(symbol);
  if (!m) return { error: "unknown market" };
  try {
    const id = SPOT_TOKEN_ID[m.symbol] ?? m.coingeckoId;
    const coin = await cached(`cgcoin:${id}`, 3600, () =>
      json<{ detail_platforms?: Record<string, { contract_address?: string; decimal_place?: number | null }> }>(
        `${CG}/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`,
        { headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" } },
      ),
    );
    const sol = coin.detail_platforms?.solana;
    if (!sol?.contract_address) return { error: `CoinGecko lists no Solana mint for ${id}` };
    const chain = await onchainMint(sol.contract_address);
    return verifyMint({ mint: sol.contract_address, owner: chain.owner, decimals: chain.decimals, cgDecimals: sol.decimal_place ?? null, scaled: chain.scaled, now: Math.floor(Date.now() / 1000) });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------- quotes

interface JupOrder { inputMint: string; outputMint: string; inAmount: string; outAmount: string; feeBps?: number; router?: string; transaction: string | null; error?: string; errorMessage?: string }

async function jupOrder(inputMint: string, outputMint: string, amountRaw: bigint): Promise<JupOrder> {
  // No taker: Jupiter returns a quote and transaction: null. We assert that.
  const url = `${JUP}/order?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw.toString()}`;
  const headers: Record<string, string> = {};
  if (process.env.JUPITER_API_KEY) headers["x-api-key"] = process.env.JUPITER_API_KEY;
  const o = await json<JupOrder>(url, { headers });
  if (o.transaction !== null && o.transaction !== undefined) throw new Error("unexpected transaction in a quote-only request; discarded");
  if (o.error || o.errorMessage) throw new Error(o.errorMessage ?? o.error);
  if (o.inputMint !== inputMint || o.outputMint !== outputMint || BigInt(o.inAmount) !== amountRaw || BigInt(o.outAmount) <= 0n)
    throw new Error("Route does not match the requested pair or quantity.");
  return o;
}

export async function exitForOrder(mint: string, raw: string) {
  const sell = await jupOrder(mint, USDC.mint, BigInt(raw));
  return Number(BigInt(sell.outAmount)) / 10 ** USDC.decimals;
}

/** A buy quote for sizeUsd of USDC, then a sell quote for exactly the quantity it buys. */
export async function routeQuote(symbol: string, sizeUsd: number, fresh = false): Promise<RouteQuote> {
  const m = market(symbol);
  if (!m) throw new Error("unknown market");
  if (!(sizeUsd > 0) || sizeUsd > 1_000_000) throw new Error("size must be between $0 and $1,000,000");
  const mc = await mintCheck(m.symbol);
  if ("error" in mc) throw new Error(mc.error);
  if (!mc.ok) throw new Error(mc.reasons.join(" "));
  const size = Math.round(sizeUsd * 100) / 100;
  const load = async () => {
    const started = Math.floor(Date.now() / 1000);
    const usdcRaw = BigInt(Math.round(size * 10 ** USDC.decimals));
    const buy = await jupOrder(USDC.mint, mc.mint, usdcRaw);
    const outRaw = BigInt(buy.outAmount);
    const toUi = (raw: bigint) => (Number(raw) / 10 ** mc.decimals) * mc.multiplier;
    const sell = outRaw > 0n ? await jupOrder(mc.mint, USDC.mint, outRaw) : null;
    return {
      key: quoteKey(m.symbol, size, "long"),
      fetchedAt: started,
      source: "Jupiter Swap API v2 /order (quote only: no taker, no transaction)",
      buy: { usdcIn: Number(BigInt(buy.inAmount)) / 10 ** USDC.decimals, tokenOutUi: toUi(outRaw), feeBps: buy.feeBps ?? null, router: buy.router ?? null },
      sell: sell ? { tokenInUi: toUi(BigInt(sell.inAmount)), usdcOut: Number(BigInt(sell.outAmount)) / 10 ** USDC.decimals, feeBps: sell.feeBps ?? null, router: sell.router ?? null } : null,
    };
  };
  return fresh ? load() : cached(`quote:${m.symbol}:${size}`, 8, load);
}

// ---------------------------------------------------------------- the desk view

export interface SealedRecord {
  agentId: number;
  seq: number;
  status: number;
  direction: "long" | "short";
  committedAt: number;
  horizonAt: number;
  entryPrice: number;
  snapshotSha256: string;
}

export interface MarketStats {
  price: number | null; change24hPct: number | null;
  marketCap: number | null; volume24h: number | null; high24h: number | null; low24h: number | null;
  change7dPct: number | null; change30dPct: number | null; ath: number | null; athChangePct: number | null;
  endpoint: string; fetchedAt: number;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** CoinGecko /coins/markets for every market in one call, cached five minutes. */
export async function allStats(): Promise<Record<string, MarketStats>> {
  return cached("stats", 300, async () => {
    const path = `/coins/markets?vs_currency=usd&ids=${MARKETS.map((x) => x.coingeckoId).join(",")}&price_change_percentage=7d,30d&per_page=50`;
    const r = await fetch(CG + path, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
    const list = (await r.json()) as Record<string, unknown>[];
    const fetchedAt = Math.floor(Date.now() / 1000);
    const out: Record<string, MarketStats> = {};
    for (const x of MARKETS) {
      const c = list.find((y) => y.id === x.coingeckoId);
      if (!c) continue;
      out[x.symbol] = {
        price: num(c.current_price), change24hPct: num(c.price_change_percentage_24h),
        marketCap: num(c.market_cap), volume24h: num(c.total_volume), high24h: num(c.high_24h), low24h: num(c.low_24h),
        change7dPct: num(c.price_change_percentage_7d_in_currency), change30dPct: num(c.price_change_percentage_30d_in_currency),
        ath: num(c.ath), athChangePct: num(c.ath_change_percentage), endpoint: "/coins/markets", fetchedAt,
      };
    }
    return out;
  });
}

/**
 * Live fair value for a tokenized stock: the median price of the perps that track
 * its share. Hyperliquid's own mark for the mapped perp (30 s cache), plus any perp
 * CoinGecko /derivatives lists for the same share (60 s cache). GLDx, SPYx and QQQx
 * have no exact perp, so they have no fair value.
 */
export async function liveFairValue(symbol: string): Promise<(FairValue & { fetchedAt: number }) | null> {
  const m = market(symbol);
  if (!m || m.kind !== "stock") return null;
  const venues: { venue: string; usd: number }[] = [];
  const map = HL_MAP[m.symbol];
  if (map) {
    const marks = await cached("hl-marks", 30, async () => ({ at: Math.floor(Date.now() / 1000), list: await new Hyperliquid().instruments() })).catch(() => null);
    const i = marks?.list.find((x) => x.coin === map.coin);
    if (i && i.markPx > 0) venues.push({ venue: `Hyperliquid ${map.coin}`, usd: i.markPx });
  }
  if (m.underlying) {
    const cg = await cached("derivatives", 60, async () => {
      const r = await fetch(`${CG}/derivatives`, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
      return (await r.json()) as { market: string; symbol: string; price: string }[];
    }).catch(() => []);
    const re = new RegExp(`(^|[^A-Z])${m.underlying}([^A-Z]|$)`);
    for (const x of cg) if (re.test((x.symbol ?? "").toUpperCase()) && !/hyperliquid/i.test(x.market)) venues.push({ venue: `${x.market} (CoinGecko)`, usd: Number(x.price) });
  }
  const fv = fairValueFrom(venues.slice(0, 5));
  return fv ? { ...fv, fetchedAt: Math.floor(Date.now() / 1000) } : null;
}

export async function deskView(symbol: string) {
  const m = market(symbol);
  if (!m) return null;
  const [r, e, arena, stats, fairValue] = await Promise.all([
    getResearch(m.symbol).catch(() => null) as Promise<Research | null>,
    ev().evidence(m).catch(() => null),
    loadArena().catch(() => null),
    allStats().then((x) => x[m.symbol] ?? null).catch(() => null),
    liveFairValue(m.symbol).catch(() => null),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const reference = e?.quote?.data ? { usd: e.quote.data.usd, time: e.quote.data.time } : null;
  const shared = r ? eligibilityAt(r, now, reference) : { state: "unavailable" as const, blockers: [{ state: "unavailable" as const, reason: "Research is not available for this market right now." }] };
  const h1 = e?.hourly.data ?? [];
  const d1 = e?.daily.data ?? [];
  const candles: CandleSet = {
    h1, h4: bucket(h1, 4 * 3600), d1, w1: bucket(d1, 7 * 86_400, 4 * 86_400), // weeks start Monday 00:00 UTC
    sources: e ? [
      { endpoint: e.hourly.endpoint.split("&x_cg")[0], fetchedAt: e.hourly.fetchedAt, points: h1.length },
      { endpoint: e.daily.endpoint.split("&x_cg")[0], fetchedAt: e.daily.fetchedAt, points: d1.length },
      { endpoint: e.quote.endpoint.split("&x_cg")[0], fetchedAt: e.quote.fetchedAt, points: 1 },
    ] : [],
  };
  const desk = arena?.agents.find((a) => a.provider === "research");
  const sealed: SealedRecord[] = (desk?.calls ?? [])
    .filter((c) => c.asset === m.symbol)
    .map((c) => ({
      agentId: desk!.agentId, seq: Number(c.seq), status: c.status, direction: c.direction === 0 ? ("long" as const) : ("short" as const),
      committedAt: Number(c.commitTime), horizonAt: Number(c.horizonTime), entryPrice: Number(c.entryPrice) / 1e8,
      snapshotSha256: Buffer.from(c.backtestHash).toString("hex"),
    }))
    .sort((a, b) => b.committedAt - a.committedAt);
  return {
    market: m,
    now,
    reference,
    change24hPct: e?.quote?.data.change24hPct ?? null,
    stats,
    fairValue,
    research: r ? {
      as_of: r.as_of, as_of_unix: r.as_of_unix, decision: r.decision, direction: directionOf(r), setup: r.setup,
      rejected_targets: r.rejected_targets ?? [], findings: r.auditor.findings, verdict: r.auditor.verdict, reasons: r.reasons,
      assumptions: r.assumptions, summary: r.analysis?.summary ?? "",
    } : null,
    shared,
    candles,
    sealed,
  };
}

export type DeskView = NonNullable<Awaited<ReturnType<typeof deskView>>>;
