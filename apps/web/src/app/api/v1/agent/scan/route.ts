import { NextRequest, NextResponse } from "next/server";
import {
  logStepFailure,
  scanHarvestOpportunities,
  toSafeUserError,
  type HarvestStrategyId,
} from "@skim/core";
import { incrementUsageStat } from "@/lib/usage";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const rawStrat = searchParams.get("strategy");
    const strategy: HarvestStrategyId =
      rawStrat === "pool_dislocation" ? "pool_dislocation" : "rwa_parity_arb";

    const maxTradeUsd = Math.min(
      5000,
      Math.max(5, Number(searchParams.get("maxTradeUsd") ?? 25) || 25)
    );
    const maxDailyLossUsd = Math.min(
      5000,
      Math.max(1, Number(searchParams.get("maxDailyLossUsd") ?? 15) || 15)
    );
    const minNetEdgeBps = Math.min(
      500,
      Math.max(0, Number(searchParams.get("minNetEdgeBps") ?? 25) || 25)
    );
    const minPoolLiquidityUsd = Math.min(
      10_000_000,
      Math.max(10_000, Number(searchParams.get("minPoolLiquidityUsd") ?? 100_000) || 100_000)
    );

    const scan = await scanHarvestOpportunities({
      strategy,
      maxTradeUsd,
      maxDailyLossUsd,
      minNetEdgeBps,
      minPoolLiquidityUsd,
    });

    await incrementUsageStat("mcpCalls", 1);

    return NextResponse.json({
      attribution: "Data by CoinGecko API",
      scan,
    });
  } catch (err) {
    logStepFailure("api:agent_scan", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not scan live Solana opportunities") },
      { status: 500 }
    );
  }
}
