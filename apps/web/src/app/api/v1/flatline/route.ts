import { NextResponse } from "next/server";
import {
  fetchLiveFlatlineMarkets,
  logStepFailure,
  toSafeUserError,
} from "@skim/core";

export const dynamic = "force-dynamic";

/**
 * Live Solana Pool Health Monitor (CoinGecko trending_pools + new_pools).
 * Zero casino bets or seeded pots — feeds the live ECG Heartbeat Monitor & 1-tap Jupiter escape hatch.
 */
export async function GET() {
  try {
    const feed = await fetchLiveFlatlineMarkets();
    return NextResponse.json({
      attribution: "Data by CoinGecko API",
      generatedAt: feed.generatedAt,
      markets: feed.markets,
      citations: feed.citations,
    });
  } catch (err) {
    logStepFailure("api:flatline_get", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not load live Solana pool pulse") },
      { status: 500 }
    );
  }
}
