import { sha256Canonical, signEd25519Message } from "./attestation.js";
import {
  CoinGeckoClient,
  type DerivativeUnderlyingItem,
  type RwaMarketItem,
} from "./coingecko.js";
import {
  getRwaAssetByIdOrSymbol,
  SOLANA_RWA_ASSETS,
  USDC_MINT,
} from "./rwa-registry.js";
import { applyScaledUiAmount, fetchToken2022MintState } from "./token2022.js";
import type {
  ApiCitation,
  FairValueAttestation,
  FairValueQuote,
  MarketRegime,
  MarketRegimeInfo,
  SolanaRwaAsset,
  Token2022MintState,
} from "./types.js";

const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";
const DEFAULT_JUPITER_BASE = "https://api.jup.ag";

/**
 * Detects exact NYSE / NASDAQ market regime in America/New_York time (DST-aware).
 * Wall Street cash equity hours: Mon–Fri 09:30–16:00 ET (closed >75% of all hours/year).
 */
export function detectMarketRegime(now: Date = new Date()): MarketRegimeInfo {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, p.value])
  );

  const weekday = parts.weekday ?? "Mon";
  const hour = Number(parts.hour ?? 0) % 24;
  const minute = Number(parts.minute ?? 0);
  const minsOfDay = hour * 60 + minute;
  const nyTimeIso = `${parts.year}-${parts.month}-${parts.day} ${String(hour).padStart(2, "0")}:${parts.minute} ET`;

  const isWeekend = weekday === "Sat" || weekday === "Sun";
  let regime: MarketRegime;
  let label: string;
  let nextTransitionLabel: string;

  if (isWeekend) {
    regime = "WEEKEND_CLOSED";
    label = "NYSE Closed (Weekend) — 24/7 Perp Price Discovery Active";
    nextTransitionLabel = "TradFi resumes Mon 04:00 ET pre-market";
  } else if (minsOfDay >= 9 * 60 + 30 && minsOfDay < 16 * 60) {
    regime = "NYSE_OPEN";
    label = "NYSE Cash Session Open";
    nextTransitionLabel = "Closes 16:00 ET";
  } else if (minsOfDay >= 4 * 60 && minsOfDay < 9 * 60 + 30) {
    regime = "PRE_MARKET";
    label = "US Pre-Market — On-Chain Perps Leading";
    nextTransitionLabel = "NYSE cash opens 09:30 ET";
  } else {
    regime = "AFTER_HOURS";
    label = "Wall Street After-Hours — 24/7 On-Chain Discovery";
    nextTransitionLabel =
      weekday === "Fri" && minsOfDay >= 16 * 60
        ? "Closed until Mon 04:00 ET"
        : "Pre-market opens 04:00 ET";
  }

  return {
    regime,
    isTradFiOpen: regime === "NYSE_OPEN",
    label,
    nyTimeIso,
    nextTransitionLabel,
  };
}

/**
 * Fetches live Jupiter executable price for $notionalUsd USDC -> target RWA mint,
 * adjusted for Token-2022 ScaledUiAmount split multipliers!
 */
async function fetchJupiterEffectiveRwaPrice(
  asset: SolanaRwaAsset,
  notionalUsd: number,
  scaledUiMultiplier: number
): Promise<{
  effectivePriceUsd: number | null;
  citation: ApiCitation | null;
}> {
  const jupBase = (
    process.env.JUPITER_API_BASE_URL ?? DEFAULT_JUPITER_BASE
  ).replace(/\/$/, "");
  const jupKey = (process.env.JUPITER_API_KEY ?? "").trim();
  const amountAtomic = Math.max(1_000_000, Math.round(notionalUsd * 1_000_000)); // USDC 6 decimals

  const headers: Record<string, string> = { Accept: "application/json" };
  if (jupKey) headers["x-api-key"] = jupKey;

  const candidates = [
    `${jupBase}/swap/v1/quote?inputMint=${USDC_MINT}&outputMint=${asset.mint}&amount=${amountAtomic}&slippageBps=100`,
    `https://lite-api.jup.ag/swap/v1/quote?inputMint=${USDC_MINT}&outputMint=${asset.mint}&amount=${amountAtomic}&slippageBps=100`,
  ];

  for (const url of candidates) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        outAmount?: string;
        inAmount?: string;
      };
      if (!json.outAmount) continue;
      const uiOut = applyScaledUiAmount(
        json.outAmount,
        asset.decimals,
        scaledUiMultiplier
      );
      if (uiOut <= 0) continue;
      const effectivePriceUsd = notionalUsd / uiOut;
      return {
        effectivePriceUsd,
        citation: {
          source: "jupiter",
          endpoint: `/swap/v1/quote?inputMint=USDC&outputMint=${asset.symbol}&amount=${amountAtomic}`,
          fetchedAt: new Date().toISOString(),
        },
      };
    } catch {
      continue;
    }
  }

  return { effectivePriceUsd: null, citation: null };
}

function matchByCandidateIds<T extends { id: string; symbol?: string; name?: string }>(
  items: T[],
  asset: SolanaRwaAsset
): T | undefined {
  const candidates = new Set([
    ...asset.coingeckoRwaIds.map((c) => c.toLowerCase()),
    asset.underlyingSymbol.toLowerCase(),
    asset.symbol.toLowerCase(),
  ]);

  // Exact ID match first
  const byId = items.find((i) => candidates.has(i.id.toLowerCase()));
  if (byId) return byId;

  // Symbol match second
  const bySymbol = items.find(
    (i) => i.symbol && candidates.has(i.symbol.toLowerCase())
  );
  if (bySymbol) return bySymbol;

  // Name substring match third
  return items.find((i) => {
    const n = (i.name ?? "").toLowerCase();
    return (
      n.includes(asset.underlyingSymbol.toLowerCase()) ||
      asset.coingeckoRwaIds.some((c) => c.length >= 4 && n.includes(c.toLowerCase()))
    );
  });
}

export interface ComputeFairValueOptions {
  cgClient?: CoinGeckoClient;
  rpcUrl?: string;
  notionalUsd?: number;
  maxAllowedSpreadBps?: number;
  skipJupiterQuote?: boolean;
}

/**
 * Computes the 24/7 Perp-Anchored Fair-Value & Off-Hours Execution Guard for a Solana RWA,
 * cryptographically signed with Ed25519 for on-chain Solana runtime verification.
 */
export async function computeRwaFairValue(
  rwaIdOrSymbol: string,
  options: ComputeFairValueOptions = {}
): Promise<FairValueQuote> {
  const asset = getRwaAssetByIdOrSymbol(rwaIdOrSymbol);
  if (!asset) {
    throw new Error(`Unsupported Solana RWA asset: ${rwaIdOrSymbol}`);
  }

  const cg = options.cgClient ?? new CoinGeckoClient();
  const rpcUrl = options.rpcUrl ?? process.env.SOLANA_RPC_URL ?? DEFAULT_SOLANA_RPC;
  const notionalUsd = options.notionalUsd ?? 500;
  const regime = detectMarketRegime();
  const maxSafeBps = regime.isTradFiOpen ? 75 : 125;
  const maxAllowedSpreadBps = options.maxAllowedSpreadBps ?? 250;

  const citations: ApiCitation[] = [];

  // 1. Live Solana RPC Token-2022 ScaledUiAmount + TransferFee decoding
  let token2022: Token2022MintState | null = null;
  try {
    token2022 = await fetchToken2022MintState(rpcUrl, asset.mint);
    citations.push({
      source: "solana_rpc",
      endpoint: `getAccountInfo(${asset.mint}) [Token-2022 TLV]`,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    token2022 = null;
  }

  const scaledUiMultiplier = token2022?.scaledUiMultiplier ?? 1;

  // 2. Parallel CoinGecko live data fetch: RWA Markets, Derivatives RWA Underlyings, Solana DEX Pools
  const [rwaMarketsRes, derivListRes, poolsRes, jupRes] = await Promise.all([
    cg.hasProKey
      ? cg.getRwaMarkets().catch(() => null)
      : Promise.resolve(null),
    cg.hasProKey
      ? cg.getDerivativeRwaUnderlyingsList().catch(() => null)
      : Promise.resolve(null),
    cg.getSolanaTokenPools(asset.mint).catch(() => null),
    options.skipJupiterQuote
      ? Promise.resolve({ effectivePriceUsd: null, citation: null })
      : fetchJupiterEffectiveRwaPrice(asset, notionalUsd, scaledUiMultiplier),
  ]);

  let matchedRwaMarket: RwaMarketItem | undefined;
  if (rwaMarketsRes) {
    citations.push(rwaMarketsRes.citation);
    matchedRwaMarket = matchByCandidateIds(rwaMarketsRes.markets, asset);
  }

  let matchedPerp: DerivativeUnderlyingItem | undefined;
  if (derivListRes && derivListRes.underlyings.length > 0) {
    citations.push(derivListRes.citation);
    const candidateUnderlying = matchByCandidateIds(
      derivListRes.underlyings,
      asset
    );
    if (candidateUnderlying) {
      const derivData = await cg
        .getDerivativeUnderlyings([candidateUnderlying.id])
        .catch(() => null);
      if (derivData && derivData.underlyings.length > 0) {
        citations.push(derivData.citation);
        matchedPerp = derivData.underlyings[0];
      }
    }
  } else if (cg.hasProKey) {
    // Direct lookup with primary candidate RWA ID
    const directDeriv = await cg
      .getDerivativeUnderlyings([asset.coingeckoRwaIds[0]])
      .catch(() => null);
    if (directDeriv && directDeriv.underlyings.length > 0) {
      citations.push(directDeriv.citation);
      matchedPerp = directDeriv.underlyings[0];
    }
  }

  let dexSpotPriceUsd = 0;
  let dexLiquidityUsd: number | null = null;
  if (poolsRes && poolsRes.pools.length > 0) {
    citations.push(poolsRes.citation);
    const topPool = poolsRes.pools[0];
    dexSpotPriceUsd = topPool.priceUsd;
    dexLiquidityUsd = poolsRes.pools.reduce((sum, p) => sum + p.liquidityUsd, 0);
  }

  if (jupRes.citation) {
    citations.push(jupRes.citation);
  }
  const jupiterEffectivePriceUsd = jupRes.effectivePriceUsd;

  // Fallback CoinGecko simple price for gold/commodities if both RWA market & pool missed
  let fallbackSimplePrice = 0;
  if (
    !matchedPerp?.current_price &&
    !matchedRwaMarket?.current_price &&
    !dexSpotPriceUsd &&
    asset.coingeckoCoinId &&
    cg.hasProKey
  ) {
    const simple = await cg
      .getSimplePrices([asset.coingeckoCoinId])
      .catch(() => null);
    if (simple) {
      citations.push(simple.citation);
      fallbackSimplePrice = simple.prices[asset.coingeckoCoinId]?.usd ?? 0;
    }
  }

  // Reconcile reference & 24/7 perp fair value prices
  // Note: GLDx tracks SPDR GLD ETF (~1/10th oz gold) while XAU perp is 1 troy oz;
  // normalize unit scale if perp vs. DEX spot differ by >5x (e.g. GLD ETF vs 1oz XAU).
  const rawPerpPrice = matchedPerp?.current_price ?? 0;
  const rawSpotAnchor =
    jupiterEffectivePriceUsd ??
    (dexSpotPriceUsd > 0 ? dexSpotPriceUsd : 0) ??
    matchedRwaMarket?.current_price ??
    fallbackSimplePrice;

  let perpFairPriceUsd = rawPerpPrice;
  if (rawPerpPrice > 0 && rawSpotAnchor > 0) {
    const ratio = rawPerpPrice / rawSpotAnchor;
    if (ratio > 5 || ratio < 0.2) {
      // Underlying commodity vs ETF share-unit ratio (e.g. XAU oz vs GLD ETF share);
      // apply perp's 24h momentum impulse onto the ETF reference spot cleanly.
      const perpChange = (matchedPerp?.price_change_percentage_24h ?? 0) / 100;
      const rwaChange = (matchedRwaMarket?.price_change_percentage_24h ?? 0) / 100;
      const impulseDelta = perpChange - rwaChange;
      perpFairPriceUsd = rawSpotAnchor * (1 + impulseDelta);
    }
  }

  if (perpFairPriceUsd <= 0) {
    perpFairPriceUsd =
      matchedRwaMarket?.current_price ||
      dexSpotPriceUsd ||
      jupiterEffectivePriceUsd ||
      fallbackSimplePrice;
  }

  if (dexSpotPriceUsd <= 0) {
    dexSpotPriceUsd = jupiterEffectivePriceUsd ?? perpFairPriceUsd;
  }

  const rawTradFiRef =
    matchedRwaMarket?.current_price && matchedRwaMarket.current_price > 0
      ? matchedRwaMarket.current_price
      : dexSpotPriceUsd;
  const refUnitRatio =
    rawTradFiRef > 0 && perpFairPriceUsd > 0
      ? rawTradFiRef / perpFairPriceUsd
      : 1;
  const tradFiReferencePriceUsd =
    refUnitRatio > 5 || refUnitRatio < 0.2 ? dexSpotPriceUsd : rawTradFiRef;

  // Implied Open Gap (%): live 24/7 perp fair value vs. unit-matched TradFi reference
  const impliedOpenGapPct =
    tradFiReferencePriceUsd > 0 &&
    Math.abs(perpFairPriceUsd - tradFiReferencePriceUsd) /
      tradFiReferencePriceUsd >
      0.0001
      ? ((perpFairPriceUsd - tradFiReferencePriceUsd) / tradFiReferencePriceUsd) *
        100
      : matchedPerp?.price_change_percentage_24h ?? 0;

  // Effective Execution Dislocation (bps): live Jupiter (or top DEX pool) vs. 24/7 Perp Fair Value
  const executionPrice = jupiterEffectivePriceUsd ?? dexSpotPriceUsd;
  const spreadDislocationBps =
    perpFairPriceUsd > 0 && executionPrice > 0
      ? Math.round(
          (Math.abs(executionPrice - perpFairPriceUsd) / perpFairPriceUsd) *
            10_000
        )
      : 0;

  let guardStatus: "SAFE" | "CAUTION" | "BLOCKED";
  let guardReason: string;
  if (perpFairPriceUsd <= 0 || executionPrice <= 0) {
    guardStatus = "CAUTION";
    guardReason =
      "Live RWA reference incomplete — verify CoinGecko Analyst API key & Solana RPC.";
  } else if (spreadDislocationBps <= maxSafeBps) {
    guardStatus = "SAFE";
    guardReason = `Solana DEX execution is within ${spreadDislocationBps} bps of 24/7 perp fair value (threshold ${maxSafeBps} bps).`;
  } else if (spreadDislocationBps <= maxAllowedSpreadBps) {
    guardStatus = "CAUTION";
    guardReason = `Elevated ${regime.isTradFiOpen ? "intraday" : "off-hours"} spread (${spreadDislocationBps} bps vs perp fair value). Smaller tranches recommended.`;
  } else {
    guardStatus = "BLOCKED";
    guardReason = `Toxic ${regime.isTradFiOpen ? "pool" : "off-hours"} dislocation (${spreadDislocationBps} bps > ${maxAllowedSpreadBps} bps max). Execution guard blocked blind fill.`;
  }

  const timestampSec = Math.floor(Date.now() / 1000);
  const expiresAtSec = timestampSec + 60; // 60s cryptographic validity window

  const cgSourceDigest = sha256Canonical({
    assetId: asset.id,
    mint: asset.mint,
    perpFairPriceUsd: Number(perpFairPriceUsd.toFixed(6)),
    dexSpotPriceUsd: Number(dexSpotPriceUsd.toFixed(6)),
    jupiterEffectivePriceUsd: jupiterEffectivePriceUsd
      ? Number(jupiterEffectivePriceUsd.toFixed(6))
      : null,
    spreadDislocationBps,
    scaledUiMultiplier,
    endpoints: citations.map((c) => c.endpoint),
  }).slice(0, 24);

  // Compact 25-byte deterministic attestation payload (SHA-256 commitment to full fair-value packet)
  // Sized specifically to fit alongside Jupiter Token-2022 swaps within Solana's 1,232-byte packet limit.
  const fullAttestationRecord = {
    version: 1,
    mint: asset.mint,
    symbol: asset.symbol,
    regime: regime.regime,
    timestampSec,
    expiresAtSec,
    perpFairPriceUsd: Number(perpFairPriceUsd.toFixed(4)),
    executionPriceUsd: Number(executionPrice.toFixed(4)),
    spreadDislocationBps,
    maxAllowedSpreadBps,
    scaledUiMultiplier: Number(scaledUiMultiplier.toFixed(6)),
    safeToSettle: guardStatus !== "BLOCKED",
    cgSourceDigest,
  };
  const commitmentHash = sha256Canonical(fullAttestationRecord);
  const canonicalMessage = `SKIM_FV1:${commitmentHash.slice(0, 32)}`;

  const signed = signEd25519Message(canonicalMessage);

  const attestation: FairValueAttestation = {
    version: 1,
    rwaId: asset.id,
    rwaSymbol: asset.symbol,
    rwaMint: asset.mint,
    regime: regime.regime,
    timestampSec,
    expiresAtSec,
    perpFairPriceUsd,
    tradFiReferencePriceUsd,
    dexSpotPriceUsd,
    jupiterEffectivePriceUsd,
    impliedOpenGapPct,
    spreadDislocationBps,
    maxAllowedSpreadBps,
    safeToSettle: guardStatus !== "BLOCKED",
    openInterestUsd: matchedPerp?.open_interest ?? 0,
    perpVolume24hUsd: matchedPerp?.total_volume ?? 0,
    fundingRate: matchedPerp?.funding_rate ?? null,
    scaledUiMultiplier,
    cgSourceDigest,
    canonicalMessage,
    messageHex: signed.messageHex,
    signatureHex: signed.signatureHex,
    signerPubkeyBase58: signed.signerPubkeyBase58,
    signerPubkeyHex: signed.signerPubkeyHex,
  };

  return {
    asset,
    regime,
    token2022,
    perpFairPriceUsd,
    tradFiReferencePriceUsd,
    dexSpotPriceUsd,
    jupiterEffectivePriceUsd,
    impliedOpenGapPct,
    spreadDislocationBps,
    guardStatus,
    guardReason,
    openInterestUsd: matchedPerp?.open_interest ?? 0,
    perpVolume24hUsd: matchedPerp?.total_volume ?? 0,
    fundingRate: matchedPerp?.funding_rate ?? null,
    dexLiquidityUsd,
    attestation,
    citations,
  };
}

/**
 * Computes 24/7 Perp Fair-Value Quotes across all supported Solana RWAs in parallel.
 */
export async function computeAllRwaFairValues(
  options: ComputeFairValueOptions = {}
): Promise<FairValueQuote[]> {
  const cg = options.cgClient ?? new CoinGeckoClient();
  const results = await Promise.all(
    SOLANA_RWA_ASSETS.map((asset) =>
      computeRwaFairValue(asset.id, { ...options, cgClient: cg })
    )
  );
  return results;
}
