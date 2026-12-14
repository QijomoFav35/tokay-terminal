import { NextRequest, NextResponse } from "next/server";
import {
  calculateBuilderFeeSplit,
  composeOptionSpreadTx,
  fetchLiveOptionChain,
  logStepFailure,
  priceDefinedRiskSpread,
  toSafeUserError,
  verifySolanaX402Request,
  type OptionSide,
} from "@skim/core";
import { getBuilderCode, recordRoutedExecution } from "@/lib/builder-store";
import { incrementUsageStat } from "@/lib/usage";

export const dynamic = "force-dynamic";

const READONLY_SIM_PAYER = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";

/**
 * Composes an unsigned, txGuard-verified Solana v0 VersionedTransaction for a
 * Defined-Risk Call or Put Spread (Ed25519Program CoinGecko Black-Scholes verification + SPL Memo v2),
 * pre-simulated live on Solana mainnet and credited to the caller's Builder Code.
 */
export async function POST(req: NextRequest) {
  try {
    const x402 = await verifySolanaX402Request({
      paymentHeader: req.headers.get("x-payment"),
      resourceDescription: "AgentRail Solana Defined-Risk Option Spread order",
    });

    if (!x402.allowed) {
      return NextResponse.json(
        { error: x402.error ?? "Payment required", x402: x402.challenge },
        { status: 402, headers: x402.headers }
      );
    }

    const body = (await req.json()) as {
      userPublicKey?: string;
      underlying?: string;
      side?: OptionSide;
      expiryHours?: number;
      targetMovePct?: number;
      budgetUsd?: number;
      builderCode?: string;
      mode?: "mainnet_sim" | "mainnet_live";
    };

    const chain = await fetchLiveOptionChain();
    const targetKey = (body.underlying ?? "sol").toLowerCase();
    const market =
      chain.markets.find(
        (m) =>
          m.underlying.id === targetKey ||
          m.underlying.symbol.toLowerCase() === targetKey
      ) ?? chain.markets[0];

    if (!market) {
      return NextResponse.json(
        { error: "No live option market available" },
        { status: 404 }
      );
    }

    const side: OptionSide =
      body.side === "PUT_SPREAD" ? "PUT_SPREAD" : "CALL_SPREAD";
    const quote = priceDefinedRiskSpread({
      underlying: market.underlying,
      spotPriceUsd: market.spotPriceUsd,
      realizedVolAnnual: market.realizedVolAnnual,
      side,
      expiryHours: Math.min(168, Math.max(1, Number(body.expiryHours ?? 24) || 24)),
      targetMovePct: Math.min(25, Math.max(1.5, Number(body.targetMovePct ?? 5) || 5)),
      budgetUsd: Math.min(5000, Math.max(5, Number(body.budgetUsd ?? 25) || 25)),
    });

    const payer = (body.userPublicKey ?? "").trim() || READONLY_SIM_PAYER;
    const builder = await getBuilderCode(body.builderCode);

    const composed = await composeOptionSpreadTx({
      userPublicKey: payer,
      quote,
      builderCode: builder.code,
    });

    const feeSplit = calculateBuilderFeeSplit(
      quote.premiumUsd,
      builder.builderFeeBps,
      builder.protocolFeeBps
    );

    const record = await recordRoutedExecution({
      builderCode: builder.code,
      agentWallet: payer,
      symbol: `${quote.symbol} ${side === "CALL_SPREAD" ? "CALL" : "PUT"} ${quote.strikeLong}/${quote.strikeShort}`,
      notionalUsd: quote.premiumUsd,
      mode: body.mode ?? "mainnet_sim",
      simulationOk: composed.simulation.ok,
      trace: {
        expectedOutputUi: quote.maxPayoutUsd,
        simCu: composed.simulation.unitsConsumed,
        bufferedCu: composed.computeUnitLimit,
        scaledUiMultiplier: 1,
        spreadDislocationBps: Math.round(quote.realizedVolAnnual * 100),
        ed25519Digest: quote.attestation.digest.slice(0, 16),
        jupiterApiVersion: "OPT-BS",
        x402Status: x402.headers["X-402-Status"] ?? "open-demo-mode",
      },
    });

    await incrementUsageStat("txsComposed", 1);

    return NextResponse.json(
      {
        attribution: "Data by CoinGecko API",
        quote,
        builder: { code: builder.code, ...feeSplit },
        execution: record,
        composed,
      },
      { headers: x402.headers }
    );
  } catch (err) {
    logStepFailure("api:options_order", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not compose option spread transaction") },
      { status: 400 }
    );
  }
}
