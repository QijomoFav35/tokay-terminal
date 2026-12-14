import { PublicKey } from "@solana/web3.js";
import { NextRequest, NextResponse } from "next/server";
import {
  composeAtomicSkimTransaction,
  logStepFailure,
  toSafeUserError,
  verifySolanaX402Request,
} from "@skim/core";
import { incrementUsageStat } from "@/lib/usage";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const x402 = await verifySolanaX402Request({
    paymentHeader: req.headers.get("x-payment"),
    resourceDescription: "SKIM Atomic Multi-Instruction VersionedTransaction Composer",
  });
  if (!x402.allowed) {
    return NextResponse.json(
      { error: x402.error, x402: x402.challenge },
      { status: 402, headers: x402.headers }
    );
  }

  try {
    const body = (await req.json()) as {
      userPublicKey?: string;
      inputMint?: string;
      outputRwaIdOrMint?: string;
      inputAmountAtomic?: string;
      slippageBps?: number;
      allowCautionOverride?: boolean;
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
        { status: 400 }
      );
    }

    new PublicKey(body.userPublicKey);
    new PublicKey(body.inputMint);

    const composed = await composeAtomicSkimTransaction({
      userPublicKey: body.userPublicKey,
      inputMint: body.inputMint,
      outputRwaIdOrMint: body.outputRwaIdOrMint,
      inputAmountAtomic: String(body.inputAmountAtomic),
      slippageBps: body.slippageBps ?? 100,
      allowCautionOverride: Boolean(body.allowCautionOverride),
    });
    await incrementUsageStat("txsComposed", 1);

    return NextResponse.json(
      { attribution: "Data by CoinGecko API", composed },
      { headers: x402.headers }
    );
  } catch (err) {
    logStepFailure("api:skim_compose", err);
    const msg = toSafeUserError(err, "Failed to compose atomic transaction");
    const status = msg.startsWith("FAIR_VALUE_GUARD_BLOCKED") || msg.startsWith("TX_GUARD_BLOCKED") ? 422 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
