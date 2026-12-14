import { PublicKey } from "@solana/web3.js";
import { NextRequest, NextResponse } from "next/server";
import { buildSkimPlan, verifySolanaX402Request } from "@skim/core";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet")?.trim() ?? "";
  try {
    new PublicKey(wallet);
  } catch {
    return NextResponse.json(
      { error: "Query param `wallet` must be a valid Solana public key." },
      { status: 400 }
    );
  }

  const x402 = await verifySolanaX402Request({
    paymentHeader: req.headers.get("x-payment"),
    resourceDescription: `SKIM Profit-to-RWA Execution Plan for ${wallet}`,
  });
  if (!x402.allowed) {
    return NextResponse.json(
      { error: x402.error, x402: x402.challenge },
      { status: 402, headers: x402.headers }
    );
  }

  try {
    const targetRwa = req.nextUrl.searchParams.get("targetRwa") ?? "GLDx";
    const skimPercent = Number(req.nextUrl.searchParams.get("skimPercent") ?? 25);
    const plan = await buildSkimPlan({
      wallet,
      targetRwaId: targetRwa,
      skimPercent: Number.isFinite(skimPercent) ? skimPercent : 25,
    });

    return NextResponse.json(
      { attribution: "Data by CoinGecko API", plan },
      { headers: x402.headers }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to build skim plan" },
      { status: 500 }
    );
  }
}
