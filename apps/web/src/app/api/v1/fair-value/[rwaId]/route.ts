import { NextRequest, NextResponse } from "next/server";
import {
  computeRwaFairValue,
  verifySolanaX402Request,
} from "@skim/core";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ rwaId: string }> }
) {
  const { rwaId } = await context.params;
  const x402 = await verifySolanaX402Request({
    paymentHeader: req.headers.get("x-payment"),
    resourceDescription: `SKIM Signed Ed25519 Fair-Value Attestation for ${rwaId}`,
  });

  if (!x402.allowed) {
    return NextResponse.json(
      { error: x402.error, x402: x402.challenge },
      { status: 402, headers: x402.headers }
    );
  }

  try {
    const notionalUsd = Number(req.nextUrl.searchParams.get("notionalUsd") ?? 500);
    const quote = await computeRwaFairValue(rwaId, {
      notionalUsd: Number.isFinite(notionalUsd) && notionalUsd > 0 ? notionalUsd : 500,
    });

    return NextResponse.json(
      {
        attribution: "Data by CoinGecko API",
        quote,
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
    const msg = err instanceof Error ? err.message : "Failed to compute fair value";
    const status = msg.includes("Unsupported") ? 404 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
