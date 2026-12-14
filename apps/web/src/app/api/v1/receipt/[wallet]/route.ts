import { PublicKey } from "@solana/web3.js";
import { NextRequest, NextResponse } from "next/server";
import {
  generateRoundTripReceipt,
  logStepFailure,
  toSafeUserError,
  verifySolanaX402Request,
} from "@skim/core";
import { incrementUsageStat } from "@/lib/usage";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ wallet: string }> }
) {
  const { wallet } = await context.params;
  try {
    new PublicKey(wallet);
  } catch {
    return NextResponse.json(
      { error: "Invalid Solana wallet address (expected base58 public key)." },
      { status: 400 }
    );
  }

  const x402 = await verifySolanaX402Request({
    paymentHeader: req.headers.get("x-payment"),
    resourceDescription: `SKIM FIFO+MFE Round-Trip Receipt for ${wallet}`,
  });

  if (!x402.allowed) {
    return NextResponse.json(
      { error: x402.error, x402: x402.challenge },
      { status: 402, headers: x402.headers }
    );
  }

  try {
    const skimBps = Number(req.nextUrl.searchParams.get("skimBps") ?? 2500);
    const receipt = await generateRoundTripReceipt(wallet, {
      skimBps: Number.isFinite(skimBps) ? skimBps : 2500,
    });
    await incrementUsageStat("receiptsAudited", 1);

    return NextResponse.json(
      {
        attribution: "Data by CoinGecko API",
        receipt,
      },
      { headers: x402.headers }
    );
  } catch (err) {
    logStepFailure("api:receipt", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Failed to generate receipt") },
      { status: 500 }
    );
  }
}
