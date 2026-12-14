import { NextRequest, NextResponse } from "next/server";
import {
  computeAllRwaFairValues,
  verifySolanaX402Request,
} from "@skim/core";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const x402 = await verifySolanaX402Request({
    paymentHeader: req.headers.get("x-payment"),
    resourceDescription: "SKIM 24/7 Perp-Anchored RWA Fair-Value Index (All Solana RWAs)",
  });

  if (!x402.allowed) {
    return NextResponse.json(
      { error: x402.error, x402: x402.challenge },
      { status: 402, headers: x402.headers }
    );
  }

  try {
    const notionalUsd = Number(req.nextUrl.searchParams.get("notionalUsd") ?? 500);
    const quotes = await computeAllRwaFairValues({
      notionalUsd: Number.isFinite(notionalUsd) && notionalUsd > 0 ? notionalUsd : 500,
    });

    return NextResponse.json(
      {
        attribution: "Data by CoinGecko API",
        count: quotes.length,
        quotes,
        x402: {
          protocol: x402.challenge.protocol,
          paid: x402.paid,
          enforced: x402.enforced,
          priceUsdc: x402.challenge.amountUsd,
        },
      },
      { headers: x402.headers }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to compute fair values" },
      { status: 500 }
    );
  }
}
