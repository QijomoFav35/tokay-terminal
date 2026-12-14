import { sha256Canonical, signEd25519Message } from "./attestation.js";
import { CoinGeckoClient } from "./coingecko.js";
import type { ApiCitation } from "./types.js";

export type PulseStatus = "HEALTHY" | "UNSTABLE" | "CRITICAL" | "FLATLINED";

export interface FlatlineMarket {
  marketId: string;
  poolAddress: string;
  tokenMint: string;
  symbol: string;
  pairName: string;
  dex: string;
  currentPriceUsd: number;
  priceChange1hPct: number;
  priceChange24hPct: number;
  liquidityUsd: number;
  volume24hUsd: number;
  buys24h: number;
  sells24h: number;
  buySellRatio: number;
  poolAgeHours: number | null;
  /** Deterministic hazard score 0-100 derived strictly from CoinGecko on-chain metrics */
  flatlineProbabilityPct: number;
  pulseStatus: PulseStatus;
  /** Heartbeat BPM for live ECG canvas visualization (0 = flatline, 55-145 = stress) */
  ecgBpm: number;
  coronerAttestation: {
    digest: string;
    signatureHex: string;
    signerPubkey: string;
  };
}

export interface FlatlineFeedResult {
  generatedAt: string;
  markets: FlatlineMarket[];
  citations: ApiCitation[];
}

/**
 * Deterministic Flatline Hazard Model:
 * Computes implied 24h rug / >50% drawdown probability strictly from live CoinGecko
 * Solana pool metrics (liquidity depth, buy/sell imbalance, 1h momentum, pool age, vol/liq ratio).
 */
export function computeFlatlineHazard(params: {
  liquidityUsd: number;
  volume24hUsd: number;
  priceChange1hPct: number;
  priceChange24hPct: number;
  buys24h: number;
  sells24h: number;
  poolAgeHours: number | null;
}): {
  flatlineProbabilityPct: number;
  pulseStatus: PulseStatus;
  ecgBpm: number;
  buySellRatio: number;
} {
  let hazard = 28; // Base long-tail Solana 24h severe-drawdown prior

  // Thin liquidity sharply raises rug / collapse risk
  if (params.liquidityUsd < 25_000) hazard += 34;
  else if (params.liquidityUsd < 100_000) hazard += 20;
  else if (params.liquidityUsd < 500_000) hazard += 8;
  else if (params.liquidityUsd > 3_000_000) hazard -= 14;

  // Fresh pool age risk
  if (params.poolAgeHours !== null) {
    if (params.poolAgeHours < 6) hazard += 18;
    else if (params.poolAgeHours < 24) hazard += 10;
    else if (params.poolAgeHours > 24 * 30) hazard -= 10;
  }

  // Buy/sell pressure skew
  const buySellRatio =
    params.sells24h > 0
      ? params.buys24h / params.sells24h
      : params.buys24h > 0
        ? 2.0
        : 1.0;

  if (buySellRatio < 0.7) hazard += 16;
  else if (buySellRatio < 0.95) hazard += 7;
  else if (buySellRatio > 1.4) hazard -= 8;

  // 1h acute bleeding or blow-off top exhaustion
  if (params.priceChange1hPct < -15) hazard += 16;
  else if (params.priceChange1hPct < -5) hazard += 8;
  else if (params.priceChange24hPct > 250) hazard += 10; // Blow-off retrace risk

  // Extreme turnover / wash churn
  const turnover =
    params.liquidityUsd > 0 ? params.volume24hUsd / params.liquidityUsd : 0;
  if (turnover > 25) hazard += 8;

  const flatlineProbabilityPct = Math.min(88, Math.max(12, Math.round(hazard)));

  let pulseStatus: PulseStatus;
  let ecgBpm: number;
  if (params.liquidityUsd < 5_000 || params.priceChange24hPct <= -75) {
    pulseStatus = "FLATLINED";
    ecgBpm = 0;
  } else if (flatlineProbabilityPct >= 62) {
    pulseStatus = "CRITICAL";
    ecgBpm = 136;
  } else if (flatlineProbabilityPct >= 42) {
    pulseStatus = "UNSTABLE";
    ecgBpm = 104;
  } else {
    pulseStatus = "HEALTHY";
    ecgBpm = 72;
  }

  return {
    flatlineProbabilityPct,
    pulseStatus,
    ecgBpm,
    buySellRatio: Number(buySellRatio.toFixed(2)),
  };
}

/**
 * Note: Removed parimutuel rug-bet quoting (moral hazard on thin dev-controlled pools).
 * Pool health is used strictly for real-time hazard monitoring and 1-tap Jupiter escape routes.
 */

/**
 * Builds live 24h Flatline Survival Markets directly from CoinGecko's live Solana
 * trending_pools and new_pools feeds, each sealed by our Ed25519 Coroner signer.
 */
export async function fetchLiveFlatlineMarkets(
  cgClient?: CoinGeckoClient
): Promise<FlatlineFeedResult> {
  const cg = cgClient ?? new CoinGeckoClient();
  const citations: ApiCitation[] = [];

  const [trendingRes, newRes] = await Promise.all([
    cg.getSolanaPoolsFeed("trending_pools", 6).catch(() => null),
    cg.getSolanaPoolsFeed("new_pools", 6).catch(() => null),
  ]);

  if (trendingRes) citations.push(trendingRes.citation);
  if (newRes) citations.push(newRes.citation);

  const combined = [
    ...(trendingRes?.pools ?? []),
    ...(newRes?.pools ?? []),
  ];

  // Deduplicate by baseMint, filter out pure stables/SOL pairs, keep 6 sharpest long-tail pools
  const seen = new Set<string>();
  const skipSymbols = new Set(["SOL", "WSOL", "USDC", "USDT", "JLP", "JITOSOL"]);
  const selected = combined
    .filter((p) => {
      const sym = p.baseSymbol.toUpperCase();
      if (skipSymbols.has(sym)) return false;
      if (!p.poolAddress || p.priceUsd <= 0) return false;
      if (seen.has(p.baseMint || sym)) return false;
      seen.add(p.baseMint || sym);
      return true;
    })
    .slice(0, 6);

  const nowMs = Date.now();

  const markets: FlatlineMarket[] = selected.map((pool) => {
    const createdMs = pool.poolCreatedAt ? Date.parse(pool.poolCreatedAt) : NaN;
    const poolAgeHours =
      !Number.isNaN(createdMs) && createdMs > 0
        ? Math.max(0.1, Number(((nowMs - createdMs) / 3600_000).toFixed(1)))
        : null;

    const { flatlineProbabilityPct, pulseStatus, ecgBpm, buySellRatio } =
      computeFlatlineHazard({
        liquidityUsd: pool.liquidityUsd,
        volume24hUsd: pool.volume24hUsd,
        priceChange1hPct: pool.priceChange1hPct,
        priceChange24hPct: pool.priceChange24hPct,
        buys24h: pool.buys24h,
        sells24h: pool.sells24h,
        poolAgeHours,
      });

    const marketId = `pls_${pool.poolAddress.slice(0, 8)}`;

    const digest = sha256Canonical({
      marketId,
      poolAddress: pool.poolAddress,
      priceUsd: pool.priceUsd,
      liquidityUsd: pool.liquidityUsd,
      flatlineProbabilityPct,
    });
    const signed = signEd25519Message(`PULSE_HEALTH_V1:${digest.slice(0, 32)}`);

    return {
      marketId,
      poolAddress: pool.poolAddress,
      tokenMint: pool.baseMint,
      symbol: pool.baseSymbol,
      pairName: pool.name,
      dex: pool.dex,
      currentPriceUsd: pool.priceUsd,
      priceChange1hPct: Number(pool.priceChange1hPct.toFixed(2)),
      priceChange24hPct: Number(pool.priceChange24hPct.toFixed(2)),
      liquidityUsd: Math.round(pool.liquidityUsd),
      volume24hUsd: Math.round(pool.volume24hUsd),
      buys24h: pool.buys24h,
      sells24h: pool.sells24h,
      buySellRatio,
      poolAgeHours,
      flatlineProbabilityPct,
      pulseStatus,
      ecgBpm,
      coronerAttestation: {
        digest,
        signatureHex: signed.signatureHex,
        signerPubkey: signed.signerPubkeyBase58,
      },
    };
  });

  return {
    generatedAt: new Date(nowMs).toISOString(),
    markets,
    citations,
  };
}
