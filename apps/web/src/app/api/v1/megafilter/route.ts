import { NextRequest, NextResponse } from "next/server";
import { CoinGeckoClient, verifySolanaX402Request } from "@skim/core";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const x402 = await verifySolanaX402Request({
    paymentHeader: req.headers.get("x-payment"),
    resourceDescription: "SKIM CoinGecko /coins/megafilter Solana & RWA Screener",
  });
  if (!x402.allowed) {
    return NextResponse.json(
      { error: x402.error, x402: x402.challenge },
      { status: 402, headers: x402.headers }
    );
  }

  const cg = new CoinGeckoClient();
  const category = req.nextUrl.searchParams.get("category") ?? "tokenized-stock";
  const minVolume24hUsd = Number(req.nextUrl.searchParams.get("minVolume") ?? 250_000);
  const perPage = Number(req.nextUrl.searchParams.get("perPage") ?? 12);

  if (!cg.hasProKey) {
    return NextResponse.json(
      {
        attribution: "Data by CoinGecko API",
        configured: false,
        coins: [],
        note: "Set COINGECKO_PRO_API_KEY in apps/web/.env.local to query CoinGecko /coins/megafilter live.",
      },
      { headers: x402.headers }
    );
  }

  try {
    const res = await cg.getCoinsMegafilter({
      category,
      minVolume24hUsd: Number.isFinite(minVolume24hUsd) ? minVolume24hUsd : 250_000,
      perPage: Number.isFinite(perPage) ? perPage : 12,
    });
    return NextResponse.json(
      {
        attribution: "Data by CoinGecko API",
        configured: true,
        citation: res.citation,
        count: res.coins.length,
        coins: res.coins,
      },
      { headers: x402.headers }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Megafilter query failed",
      },
      { status: 500, headers: x402.headers }
    );
  }
}
