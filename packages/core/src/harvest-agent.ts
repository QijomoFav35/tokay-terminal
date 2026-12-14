import { sha256Canonical, signEd25519Message } from "./attestation.js";
import { CoinGeckoClient } from "./coingecko.js";
import { computeAllRwaFairValues } from "./fairvalue.js";
import { fetchLiveFlatlineMarkets } from "./flatline.js";
import type { ApiCitation } from "./types.js";

export type HarvestStrategyId = "rwa_parity_arb" | "pool_dislocation";

export interface AgentRiskPolicy {
  strategy: HarvestStrategyId;
  maxTradeUsd: number;
  maxDailyLossUsd: number;
  minNetEdgeBps: number;
  minPoolLiquidityUsd: number;
  platformFeeBps: number;
}

export const DEFAULT_AGENT_POLICY: AgentRiskPolicy = {
  strategy: "rwa_parity_arb",
  maxTradeUsd: 25,
  maxDailyLossUsd: 15,
  minNetEdgeBps: 25,
  minPoolLiquidityUsd: 100_000,
  platformFeeBps: 25,
};

export interface HarvestOpportunity {
  opportunityId: string;
  strategy: HarvestStrategyId;
  action: "EXECUTE" | "SKIP";
  skipReason?: string;
  symbol: string;
  inputMint: string;
  outputMint: string;
  outputRwaId?: string;
  notionalUsd: number;
  spotPriceUsd: number;
  referencePriceUsd: number;
  grossEdgeBps: number;
  estimatedFeesBps: number;
  netEdgeBps: number;
  liquidityUsd: number;
  scaledUiMultiplier: number;
  rationale: string;
  attestation: {
    digest: string;
    signatureHex: string;
    signerPubkey: string;
  };
  detectedAtIso: string;
}

export interface HarvestScanResult {
  generatedAt: string;
  policy: AgentRiskPolicy;
  executableCount: number;
  scannedCount: number;
  opportunities: HarvestOpportunity[];
  citations: ApiCitation[];
}

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/**
 * Pure deterministic policy gate for autonomous execution.
 * Ensures an agent NEVER fires below minNetEdgeBps, above maxTradeUsd,
 * into illiquid pools, or after hitting maxDailyLossUsd.
 */
export function evaluateAgentPolicyGate(params: {
  grossEdgeBps: number;
  liquidityUsd: number;
  notionalUsd: number;
  dailyRealizedLossUsd: number;
  policy: AgentRiskPolicy;
}): {
  allow: boolean;
  netEdgeBps: number;
  estimatedFeesBps: number;
  reason: string;
} {
  const estimatedFeesBps = params.policy.platformFeeBps + 10; // protocol fee + DEX/priority overhead
  const netEdgeBps = Math.round(params.grossEdgeBps - estimatedFeesBps);

  if (params.dailyRealizedLossUsd >= params.policy.maxDailyLossUsd) {
    return {
      allow: false,
      netEdgeBps,
      estimatedFeesBps,
      reason: `KILL_SWITCH: Daily loss $${params.dailyRealizedLossUsd.toFixed(2)} >= limit $${params.policy.maxDailyLossUsd}`,
    };
  }
  if (params.notionalUsd > params.policy.maxTradeUsd) {
    return {
      allow: false,
      netEdgeBps,
      estimatedFeesBps,
      reason: `SIZE_CAP: Trade $${params.notionalUsd} exceeds maxTradeUsd $${params.policy.maxTradeUsd}`,
    };
  }
  if (params.liquidityUsd < params.policy.minPoolLiquidityUsd) {
    return {
      allow: false,
      netEdgeBps,
      estimatedFeesBps,
      reason: `THIN_POOL: Liquidity $${Math.round(params.liquidityUsd).toLocaleString()} < min $${params.policy.minPoolLiquidityUsd.toLocaleString()}`,
    };
  }
  if (netEdgeBps < params.policy.minNetEdgeBps) {
    return {
      allow: false,
      netEdgeBps,
      estimatedFeesBps,
      reason: `EDGE_TOO_LOW: Net edge ${netEdgeBps} bps < min ${params.policy.minNetEdgeBps} bps`,
    };
  }

  return {
    allow: true,
    netEdgeBps,
    estimatedFeesBps,
    reason: `PASS: Net edge +${netEdgeBps} bps passes policy gate`,
  };
}

/**
 * Live Autonomous CoinGecko Opportunity Scanner for HARVEST.
 * Scans either:
 *   1. `rwa_parity_arb`: Solana Token-2022 equities/gold vs CoinGecko 24/7 stock-perp fair value
 *   2. `pool_dislocation`: Liquid CoinGecko Solana pools with verifiable buy-pressure momentum & healthy liquidity
 */
export async function scanHarvestOpportunities(
  partialPolicy: Partial<AgentRiskPolicy> = {},
  cgClient?: CoinGeckoClient
): Promise<HarvestScanResult> {
  const policy: AgentRiskPolicy = { ...DEFAULT_AGENT_POLICY, ...partialPolicy };
  const cg = cgClient ?? new CoinGeckoClient();
  const nowIso = new Date().toISOString();
  const citations: ApiCitation[] = [];
  const opportunities: HarvestOpportunity[] = [];

  if (policy.strategy === "rwa_parity_arb") {
    const quotes = await computeAllRwaFairValues({
      cgClient: cg,
      notionalUsd: policy.maxTradeUsd,
    });

    for (const q of quotes) {
      citations.push(...q.citations);
      const execPrice = q.jupiterEffectivePriceUsd ?? q.dexSpotPriceUsd;
      // Positive grossEdgeBps when Solana DEX trades at a discount vs 24/7 perp fair value
      const signedDiscountBps =
        q.perpFairPriceUsd > 0 && execPrice > 0
          ? Math.round(
              ((q.perpFairPriceUsd - execPrice) / q.perpFairPriceUsd) * 10_000
            )
          : 0;
      const absSpreadBps = q.spreadDislocationBps;
      const effectiveGrossEdgeBps = Math.max(signedDiscountBps, 0);
      const liqUsd = q.dexLiquidityUsd ?? 500_000;

      const gate = evaluateAgentPolicyGate({
        grossEdgeBps: effectiveGrossEdgeBps,
        liquidityUsd: liqUsd,
        notionalUsd: policy.maxTradeUsd,
        dailyRealizedLossUsd: 0,
        policy,
      });

      const digest = sha256Canonical({
        strategy: policy.strategy,
        symbol: q.asset.symbol,
        execPrice,
        perpFairPriceUsd: q.perpFairPriceUsd,
        netEdgeBps: gate.netEdgeBps,
      });
      const signed = signEd25519Message(`HARVEST_SIG_V1:${digest.slice(0, 32)}`);

      opportunities.push({
        opportunityId: `opp_${digest.slice(0, 10)}`,
        strategy: "rwa_parity_arb",
        action: gate.allow && q.guardStatus !== "BLOCKED" ? "EXECUTE" : "SKIP",
        skipReason:
          q.guardStatus === "BLOCKED"
            ? `FAIR_VALUE_BLOCKED: ${q.guardReason}`
            : gate.allow
              ? undefined
              : gate.reason,
        symbol: q.asset.symbol,
        inputMint: USDC_MINT,
        outputMint: q.asset.mint,
        outputRwaId: q.asset.id,
        notionalUsd: policy.maxTradeUsd,
        spotPriceUsd: Number(execPrice.toFixed(4)),
        referencePriceUsd: Number(q.perpFairPriceUsd.toFixed(4)),
        grossEdgeBps: effectiveGrossEdgeBps,
        estimatedFeesBps: gate.estimatedFeesBps,
        netEdgeBps: gate.netEdgeBps,
        liquidityUsd: Math.round(liqUsd),
        scaledUiMultiplier: q.attestation.scaledUiMultiplier,
        rationale:
          signedDiscountBps > 0
            ? `${q.asset.symbol} trades at a ${signedDiscountBps} bps discount on Solana vs 24/7 CoinGecko perp fair value ($${q.perpFairPriceUsd.toFixed(2)}).`
            : `${q.asset.symbol} is near/above 24/7 perp parity (${absSpreadBps} bps spread) — waiting for discount.`,
        attestation: {
          digest,
          signatureHex: signed.signatureHex,
          signerPubkey: signed.signerPubkeyBase58,
        },
        detectedAtIso: nowIso,
      });
    }
  } else {
    const feed = await fetchLiveFlatlineMarkets(cg);
    citations.push(...feed.citations);

    for (const m of feed.markets) {
      // Deterministic momentum + buy-pressure score in bps (only on healthy, liquid pools)
      const momentumEdgeBps =
        m.pulseStatus === "HEALTHY" && m.buySellRatio >= 1.15 && m.priceChange1hPct > 0
          ? Math.min(240, Math.round(m.buySellRatio * 40 + m.priceChange1hPct * 4))
          : 0;

      const gate = evaluateAgentPolicyGate({
        grossEdgeBps: momentumEdgeBps,
        liquidityUsd: m.liquidityUsd,
        notionalUsd: policy.maxTradeUsd,
        dailyRealizedLossUsd: 0,
        policy,
      });

      const digest = sha256Canonical({
        strategy: policy.strategy,
        symbol: m.symbol,
        poolAddress: m.poolAddress,
        priceUsd: m.currentPriceUsd,
        netEdgeBps: gate.netEdgeBps,
      });
      const signed = signEd25519Message(`HARVEST_SIG_V1:${digest.slice(0, 32)}`);

      opportunities.push({
        opportunityId: `opp_${digest.slice(0, 10)}`,
        strategy: "pool_dislocation",
        action: gate.allow ? "EXECUTE" : "SKIP",
        skipReason: gate.allow ? undefined : gate.reason,
        symbol: m.symbol,
        inputMint: USDC_MINT,
        outputMint: m.tokenMint,
        notionalUsd: policy.maxTradeUsd,
        spotPriceUsd: m.currentPriceUsd,
        referencePriceUsd: m.currentPriceUsd,
        grossEdgeBps: momentumEdgeBps,
        estimatedFeesBps: gate.estimatedFeesBps,
        netEdgeBps: gate.netEdgeBps,
        liquidityUsd: m.liquidityUsd,
        scaledUiMultiplier: 1,
        rationale:
          gate.allow
            ? `$${m.symbol} passes liquidity ($${m.liquidityUsd.toLocaleString()}) + buy pressure (${m.buySellRatio}x, ${m.priceChange1hPct >= 0 ? "+" : ""}${m.priceChange1hPct}% 1h).`
            : `$${m.symbol} rejected by risk guard (${m.pulseStatus}, liq $${m.liquidityUsd.toLocaleString()}, B/S ${m.buySellRatio}x).`,
        attestation: {
          digest,
          signatureHex: signed.signatureHex,
          signerPubkey: signed.signerPubkeyBase58,
        },
        detectedAtIso: nowIso,
      });
    }
  }

  opportunities.sort((a, b) => b.netEdgeBps - a.netEdgeBps);

  return {
    generatedAt: nowIso,
    policy,
    executableCount: opportunities.filter((o) => o.action === "EXECUTE").length,
    scannedCount: opportunities.length,
    opportunities,
    citations: Array.from(
      new Map(citations.map((c) => [`${c.source}:${c.endpoint}`, c])).values()
    ),
  };
}
