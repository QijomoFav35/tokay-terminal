import { sha256Canonical, signEd25519Message } from "./attestation.js";
import { CoinGeckoClient } from "./coingecko.js";
import { computeRwaFairValue } from "./fairvalue.js";
import {
  RWA_MINTS_SET,
  SOLANA_RWA_ASSETS,
  STABLE_OR_SOL_MINTS,
} from "./rwa-registry.js";
import type {
  ApiCitation,
  CounterfactualRwaOutcome,
  OhlcvCandle,
  RoundTripPosition,
  RoundTripReceipt,
  WalletBalanceItem,
  WalletTradeItem,
} from "./types.js";

interface FifoLot {
  qty: number;
  unitCostUsd: number;
  timestamp: number;
}

/**
 * Liquidity-weighted wick filter (prevents thin-pool 1-block scam wicks from inflating MFE).
 * Returns the verified maximum executable price seen inside [windowStartSec, windowEndSec].
 */
export function computeFilteredPeakPrice(
  candles: OhlcvCandle[],
  windowStartSec: number,
  windowEndSec: number,
  poolLiquidityUsd: number | null
): { peakPrice: number; wickFiltered: boolean } {
  const inWindow = candles.filter(
    (c) => c.timestamp >= windowStartSec - 3600 && c.timestamp <= windowEndSec + 3600
  );
  if (inWindow.length === 0) {
    return { peakPrice: 0, wickFiltered: false };
  }

  const minReliableCandleVol = Math.max(1_500, (poolLiquidityUsd ?? 0) * 0.015);
  let peakPrice = 0;
  let wickFiltered = false;

  for (const c of inWindow) {
    const isAnomalousWick =
      c.close > 0 &&
      c.high > c.close * 1.45 &&
      c.volumeUsd < minReliableCandleVol;

    const candidate = isAnomalousWick ? Math.max(c.open, c.close) : c.high;
    if (isAnomalousWick) wickFiltered = true;
    if (candidate > peakPrice) peakPrice = candidate;
  }

  return { peakPrice, wickFiltered };
}

/**
 * Pure FIFO tax-lot & path-dependent holding-interval reconstruction from wallet trades.
 * Exported directly for unit testing & deterministic verification.
 */
export function reconstructFifoPosition(
  mint: string,
  symbol: string,
  trades: WalletTradeItem[],
  currentBalance: WalletBalanceItem | undefined,
  candles: OhlcvCandle[],
  poolAddress: string | null,
  poolLiquidityUsd: number | null,
  nowSec = Math.floor(Date.now() / 1000)
): RoundTripPosition | null {
  const sorted = [...trades].sort((a, b) => a.timestamp - b.timestamp);
  if (sorted.length === 0 && !currentBalance) return null;

  const lots: FifoLot[] = [];
  let totalCostUsd = 0;
  let totalRealizedUsd = 0;
  let maxQtyHeld = 0;
  let currentQty = 0;
  let entryTimestamp = sorted[0]?.timestamp ?? nowSec - 86_400 * 7;
  let lastTradeTs = sorted[sorted.length - 1]?.timestamp ?? nowSec;

  for (const t of sorted) {
    if (t.tokenAmount <= 0 || t.priceUsd <= 0) continue;
    if (t.side === "buy") {
      lots.push({ qty: t.tokenAmount, unitCostUsd: t.priceUsd, timestamp: t.timestamp });
      totalCostUsd += t.volumeUsd > 0 ? t.volumeUsd : t.tokenAmount * t.priceUsd;
      currentQty += t.tokenAmount;
      if (currentQty > maxQtyHeld) maxQtyHeld = currentQty;
    } else {
      let remaining = t.tokenAmount;
      totalRealizedUsd += t.volumeUsd > 0 ? t.volumeUsd : t.tokenAmount * t.priceUsd;
      while (remaining > 0 && lots.length > 0) {
        const head = lots[0];
        if (head.qty <= remaining) {
          remaining -= head.qty;
          lots.shift();
        } else {
          head.qty -= remaining;
          remaining = 0;
        }
      }
      currentQty = Math.max(0, currentQty - t.tokenAmount);
    }
  }

  const holdingQty = currentBalance?.balance ?? currentQty;
  const currentHoldingUsd = currentBalance?.valueUsd ?? 0;
  const status: "open" | "closed" = currentHoldingUsd > 5 ? "open" : "closed";
  const exitTimestamp = status === "open" ? null : lastTradeTs;
  const windowEnd = exitTimestamp ?? nowSec;

  if (totalCostUsd <= 0 && currentHoldingUsd > 0) {
    // Wallet received token via transfer/airdrop without DEX buy record
    totalCostUsd = currentHoldingUsd;
    maxQtyHeld = holdingQty;
  }
  if (totalCostUsd < 5 && currentHoldingUsd < 5) return null;

  // Evaluate liquidity-filtered peak price inside the exact holding window
  const { peakPrice: candlePeak, wickFiltered } = computeFilteredPeakPrice(
    candles,
    entryTimestamp,
    windowEnd,
    poolLiquidityUsd
  );

  const highestTradePrice = sorted.reduce((m, t) => Math.max(m, t.priceUsd), 0);
  const currentPrice = currentBalance?.priceUsd ?? 0;
  const effectivePeakPrice = Math.max(candlePeak, highestTradePrice, currentPrice);

  const effectivePeakQty = Math.max(maxQtyHeld, holdingQty);
  const peakUnrealizedValueUsd =
    effectivePeakQty > 0 && effectivePeakPrice > 0
      ? Math.max(
          effectivePeakQty * effectivePeakPrice,
          totalRealizedUsd + currentHoldingUsd
        )
      : totalRealizedUsd + currentHoldingUsd;

  const currentOrRealizedValueUsd = totalRealizedUsd + currentHoldingUsd;
  const peakMultiple =
    totalCostUsd > 0 ? peakUnrealizedValueUsd / totalCostUsd : 1;

  // Only count round-trip loss on gains ABOVE cost basis (unrealized peak profit given back)
  const peakProfitAboveCost = Math.max(0, peakUnrealizedValueUsd - totalCostUsd);
  const retainedProfitUsd = Math.max(0, currentOrRealizedValueUsd - totalCostUsd);
  const roundTripLossUsd = Math.max(0, peakProfitAboveCost - retainedProfitUsd);

  return {
    mint,
    symbol,
    poolAddress,
    entryTimestamp,
    exitTimestamp,
    status,
    costBasisUsd: Number(totalCostUsd.toFixed(2)),
    peakUnrealizedValueUsd: Number(peakUnrealizedValueUsd.toFixed(2)),
    currentOrRealizedValueUsd: Number(currentOrRealizedValueUsd.toFixed(2)),
    peakMultiple: Number(peakMultiple.toFixed(2)),
    roundTripLossUsd: Number(roundTripLossUsd.toFixed(2)),
    retainedProfitUsd: Number(retainedProfitUsd.toFixed(2)),
    wickFiltered,
    poolLiquidityUsd,
    tradesCount: sorted.length,
  };
}

function findClosestPrice(
  series: Array<[number, number]>,
  targetTsSec: number,
  fallbackPrice: number
): number {
  if (series.length === 0) return fallbackPrice;
  const targetMs = targetTsSec * 1000;
  let best = series[0];
  let bestDist = Math.abs(series[0][0] - targetMs);
  for (const pt of series) {
    const dist = Math.abs(pt[0] - targetMs);
    if (dist < bestDist) {
      best = pt;
      bestDist = dist;
    }
  }
  return best[1] > 0 ? best[1] : fallbackPrice;
}

export interface GenerateReceiptOptions {
  cgClient?: CoinGeckoClient;
  rpcUrl?: string;
  skimBps?: number; // Default 2500 = 25% of peak gains skimmed into RWA
}

/**
 * Generates a cryptographically signed Round-Trip Receipt for any Solana wallet
 * using CoinGecko's Dec 2026 Solana Wallet API + Pool OHLCV + RWA Market Charts.
 */
export async function generateRoundTripReceipt(
  wallet: string,
  options: GenerateReceiptOptions = {}
): Promise<RoundTripReceipt> {
  const cg = options.cgClient ?? new CoinGeckoClient();
  const skimBps = Math.min(8000, Math.max(500, options.skimBps ?? 2500));
  const skimFraction = skimBps / 10_000;
  const citations: ApiCitation[] = [];

  let balances: WalletBalanceItem[] = [];
  let trades: WalletTradeItem[] = [];
  let dataSourceMode: RoundTripReceipt["dataSourceMode"] = "coingecko_analyst_live";

  if (cg.hasProKey) {
    const [balRes, tradeRes, pnlRes] = await Promise.all([
      cg.getSolanaWalletBalances(wallet).catch(() => null),
      cg.getSolanaWalletTrades(wallet).catch(() => null),
      cg.getSolanaWalletPnl(wallet).catch(() => null),
    ]);

    if (balRes) {
      balances = balRes.balances;
      citations.push(balRes.citation);
    }
    if (tradeRes) {
      trades = tradeRes.trades;
      citations.push(tradeRes.citation);
    }
    if (pnlRes) {
      citations.push(pnlRes.citation);
    }
  } else {
    dataSourceMode = "public_fallback";
  }

  // Group trades by long-tail token mint (exclude stables/SOL & existing RWAs)
  const tradesByMint = new Map<string, WalletTradeItem[]>();
  for (const t of trades) {
    if (STABLE_OR_SOL_MINTS.has(t.tokenMint) || RWA_MINTS_SET.has(t.tokenMint)) {
      continue;
    }
    const list = tradesByMint.get(t.tokenMint) ?? [];
    list.push(t);
    tradesByMint.set(t.tokenMint, list);
  }

  const balanceByMint = new Map<string, WalletBalanceItem>();
  for (const b of balances) {
    balanceByMint.set(b.mint, b);
    if (
      !STABLE_OR_SOL_MINTS.has(b.mint) &&
      !RWA_MINTS_SET.has(b.mint) &&
      b.valueUsd >= 10 &&
      !tradesByMint.has(b.mint)
    ) {
      tradesByMint.set(b.mint, []);
    }
  }

  // Rank top 8 most significant long-tail tokens by volume + current value
  const rankedMints = [...tradesByMint.entries()]
    .map(([mint, mintTrades]) => {
      const bal = balanceByMint.get(mint);
      const totalVol = mintTrades.reduce((s, t) => s + t.volumeUsd, 0);
      return {
        mint,
        trades: mintTrades,
        balance: bal,
        score: totalVol + (bal?.valueUsd ?? 0),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  // Fetch pool liquidity + hourly OHLCV for each candidate mint in parallel
  const positionsRaw = await Promise.all(
    rankedMints.map(async (entry) => {
      const symbol =
        entry.balance?.symbol ?? entry.trades[0]?.tokenSymbol ?? entry.mint.slice(0, 5);
      let poolAddress =
        entry.balance?.poolAddress ??
        entry.trades.find((t) => t.poolAddress)?.poolAddress ??
        null;
      let poolLiquidityUsd = entry.balance?.liquidityUsd ?? null;

      if (!poolAddress) {
        const poolsRes = await cg
          .getSolanaTokenPools(entry.mint)
          .catch(() => null);
        if (poolsRes && poolsRes.pools.length > 0) {
          citations.push(poolsRes.citation);
          poolAddress = poolsRes.pools[0].poolAddress;
          poolLiquidityUsd = poolsRes.pools[0].liquidityUsd;
        }
      }

      let candles: OhlcvCandle[] = [];
      if (poolAddress) {
        const ohlcvRes = await cg
          .getSolanaPoolOhlcv(poolAddress, "hour", 1, 240)
          .catch(() => null);
        if (ohlcvRes) {
          citations.push(ohlcvRes.citation);
          candles = ohlcvRes.candles;
        }
      }

      return reconstructFifoPosition(
        entry.mint,
        symbol,
        entry.trades,
        entry.balance,
        candles,
        poolAddress,
        poolLiquidityUsd
      );
    })
  );

  const positions = positionsRaw
    .filter((p): p is RoundTripPosition => p !== null)
    .sort((a, b) => b.roundTripLossUsd - a.roundTripLossUsd);

  const totalPeakUnrealizedGainsUsd = positions.reduce(
    (s, p) => s + Math.max(0, p.peakUnrealizedValueUsd - p.costBasisUsd),
    0
  );
  const totalRetainedGainsUsd = positions.reduce(
    (s, p) => s + p.retainedProfitUsd,
    0
  );
  const totalRoundTripTaxUsd = positions.reduce(
    (s, p) => s + p.roundTripLossUsd,
    0
  );
  const roundTripRatioPct =
    totalPeakUnrealizedGainsUsd > 0
      ? Math.min(
          100,
          (totalRoundTripTaxUsd / totalPeakUnrealizedGainsUsd) * 100
        )
      : 0;

  const greenPositions = positions.filter(
    (p) => p.status === "open" && p.retainedProfitUsd > 10
  );
  const greenPositionsSkimmableUsd = greenPositions.reduce(
    (s, p) => s + p.retainedProfitUsd * skimFraction,
    0
  );

  // Counterfactual RWA Compounding against top 3 Solana RWAs (GLDx, NVDAx, TSLAx)
  const targetAssets = SOLANA_RWA_ASSETS.slice(0, 3);
  const counterfactuals: CounterfactualRwaOutcome[] = await Promise.all(
    targetAssets.map(async (asset) => {
      const fv = await computeRwaFairValue(asset.id, {
        cgClient: cg,
        rpcUrl: options.rpcUrl,
        skipJupiterQuote: true,
      }).catch(() => null);

      const currentPrice = fv?.perpFairPriceUsd || 0;
      let chartPrices: Array<[number, number]> = [];
      if (cg.hasProKey) {
        const chart = await cg
          .getRwaMarketChart(asset.coingeckoRwaIds[0], 90)
          .catch(() => null);
        if (chart) {
          citations.push(chart.citation);
          chartPrices = chart.prices;
        }
      }

      // Simulate skimming `skimFraction` of each position's peak profit at the time it peaked
      let totalSkimmedPrincipalUsd = 0;
      let estimatedUnitsOwned = 0;
      for (const p of positions) {
        const peakGain = Math.max(0, p.peakUnrealizedValueUsd - p.costBasisUsd);
        if (peakGain <= 0) continue;
        const skimUsd = peakGain * skimFraction;
        totalSkimmedPrincipalUsd += skimUsd;
        const histPrice = findClosestPrice(
          chartPrices,
          p.exitTimestamp ?? p.entryTimestamp,
          currentPrice
        );
        if (histPrice > 0) {
          estimatedUnitsOwned += skimUsd / histPrice;
        }
      }

      const currentValueUsd =
        currentPrice > 0 ? estimatedUnitsOwned * currentPrice : totalSkimmedPrincipalUsd;
      const rwaAppreciationUsd = currentValueUsd - totalSkimmedPrincipalUsd;
      const rwaReturnPct =
        totalSkimmedPrincipalUsd > 0
          ? (rwaAppreciationUsd / totalSkimmedPrincipalUsd) * 100
          : 0;

      return {
        rwaAssetId: asset.id,
        rwaSymbol: asset.symbol,
        rwaName: asset.name,
        rwaMint: asset.mint,
        skimBps,
        totalSkimmedPrincipalUsd: Number(totalSkimmedPrincipalUsd.toFixed(2)),
        estimatedUnitsOwned: Number(estimatedUnitsOwned.toFixed(4)),
        currentValueUsd: Number(currentValueUsd.toFixed(2)),
        rwaAppreciationUsd: Number(rwaAppreciationUsd.toFixed(2)),
        rwaReturnPct: Number(rwaReturnPct.toFixed(2)),
        currentRwaPriceUsd: Number(currentPrice.toFixed(2)),
      };
    })
  );

  const generatedAt = new Date().toISOString();
  const unsignedBody = {
    wallet,
    generatedAt,
    skimBps,
    dataSourceMode,
    summary: {
      analyzedTokens: positions.length,
      analyzedTrades: trades.length,
      totalPeakUnrealizedGainsUsd: Number(totalPeakUnrealizedGainsUsd.toFixed(2)),
      totalRetainedGainsUsd: Number(totalRetainedGainsUsd.toFixed(2)),
      totalRoundTripTaxUsd: Number(totalRoundTripTaxUsd.toFixed(2)),
      roundTripRatioPct: Number(roundTripRatioPct.toFixed(1)),
      greenPositionsCount: greenPositions.length,
      greenPositionsSkimmableUsd: Number(greenPositionsSkimmableUsd.toFixed(2)),
    },
    positions,
    counterfactuals,
  };

  const evidenceDigest = sha256Canonical(unsignedBody);
  const signed = signEd25519Message(`SKIM_RECEIPT_V1|${evidenceDigest}`);

  // Deduplicate citations by endpoint
  const uniqueCitations = Array.from(
    new Map(citations.map((c) => [`${c.source}:${c.endpoint}`, c])).values()
  );

  return {
    receiptId: `rcpt_${evidenceDigest.slice(0, 12)}`,
    ...unsignedBody,
    evidenceDigest,
    signatureHex: signed.signatureHex,
    signerPubkey: signed.signerPubkeyBase58,
    citations: uniqueCitations,
  };
}
