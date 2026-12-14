import { NextRequest, NextResponse } from "next/server";
import {
  calculateBuilderFeeSplit,
  composeAtomicSkimTransaction,
  logStepFailure,
  toSafeUserError,
  verifySolanaX402Request,
} from "@skim/core";
import { getBuilderCode, recordRoutedExecution } from "@/lib/builder-store";
import { incrementUsageStat } from "@/lib/usage";

export const dynamic = "force-dynamic";

/**
 * Guarded Autonomous Agent & Builder-Code Execution Endpoint.
 * Supports Solana x402 USDC payment headers + Builder Code platformFeeBps splits.
 * Returns an unsigned, txGuard-verified, 1.35x CU-buffered, Ed25519-attested
 * Solana v0 VersionedTransaction with full replayable execution proof.
 */
export async function POST(req: NextRequest) {
  try {
    const x402 = await verifySolanaX402Request({
      paymentHeader: req.headers.get("x-payment"),
      resourceDescription: "AgentRail guarded Solana v0 execution & pre-flight simulation",
    });

    if (!x402.allowed) {
      return NextResponse.json(
        { error: x402.error ?? "Payment required", x402: x402.challenge },
        { status: 402, headers: x402.headers }
      );
    }

    const body = (await req.json()) as {
      userPublicKey?: string;
      inputMint?: string;
      outputRwaIdOrMint?: string;
      inputAmountAtomic?: string;
      slippageBps?: number;
      notionalUsd?: number;
      builderCode?: string;
      mode?: "mainnet_sim" | "mainnet_live";
      txSignature?: string;
    };

    if (
      !body.userPublicKey ||
      !body.inputMint ||
      !body.outputRwaIdOrMint ||
      !body.inputAmountAtomic
    ) {
      return NextResponse.json(
        {
          error:
            "Missing required fields: userPublicKey, inputMint, outputRwaIdOrMint, inputAmountAtomic",
        },
        { status: 400, headers: x402.headers }
      );
    }

    const builder = await getBuilderCode(body.builderCode);
    const composed = await composeAtomicSkimTransaction({
      userPublicKey: body.userPublicKey,
      inputMint: body.inputMint,
      outputRwaIdOrMint: body.outputRwaIdOrMint,
      inputAmountAtomic: body.inputAmountAtomic,
      slippageBps: body.slippageBps ?? 100,
    });

    const notionalUsd = Math.max(
      1,
      Number(body.notionalUsd ?? Number(body.inputAmountAtomic) / 1_000_000) || 25
    );
    const feeSplit = calculateBuilderFeeSplit(
      notionalUsd,
      builder.builderFeeBps,
      builder.protocolFeeBps
    );

    const record = await recordRoutedExecution({
      builderCode: builder.code,
      agentWallet: body.userPublicKey,
      symbol: composed.attestation.rwaSymbol,
      notionalUsd,
      mode: body.mode ?? "mainnet_sim",
      simulationOk: composed.simulation.ok,
      txSignature: body.txSignature,
      trace: {
        expectedOutputUi: composed.expectedOutputUi,
        simCu: composed.simulation.unitsConsumed,
        bufferedCu: composed.computeUnitLimit,
        scaledUiMultiplier: composed.scaledUiMultiplier,
        spreadDislocationBps: composed.attestation.spreadDislocationBps,
        ed25519Digest: composed.attestation.cgSourceDigest.slice(0, 16),
        jupiterApiVersion: composed.jupiterApiVersion,
        x402Status: x402.headers["X-402-Status"] ?? "open-demo-mode",
      },
    });

    await incrementUsageStat("txsComposed", 1);

    return NextResponse.json(
      {
        attribution: "Data by CoinGecko API",
        x402: {
          status: x402.headers["X-402-Status"],
          enforced: x402.enforced,
          paid: x402.paid,
          priceUsdc: x402.challenge.amountUsd,
        },
        builder: {
          code: builder.code,
          displayName: builder.displayName,
          feeWallet: builder.feeWallet,
          ...feeSplit,
        },
        execution: record,
        composed,
      },
      { headers: x402.headers }
    );
  } catch (err) {
    logStepFailure("api:agent_execute", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not compose guarded agent execution") },
      { status: 400 }
    );
  }
}
