import { NextRequest, NextResponse } from "next/server";
import {
  fetchLiveOptionChain,
  logStepFailure,
  OPTION_UNDERLYINGS,
  priceDefinedRiskSpread,
  toSafeUserError,
  type OptionSide,
} from "@skim/core";

export const dynamic = "force-dynamic";

/**
 * Live Solana Defined-Risk Options Chain (Black-Scholes-Merton priced from CoinGecko live prices & vol).
 * Supports custom quoting via query params (?underlying=sol&side=CALL_SPREAD&expiryHours=24&targetMovePct=6&budgetUsd=50).
 */
export async function GET(req: NextRequest) {
  try {
    const chain = await fetchLiveOptionChain();
    const { searchParams } = req.nextUrl;
    const underlyingParam = (searchParams.get("underlying") ?? "").toLowerCase();

    let customQuote = null;
    if (underlyingParam) {
      const market =
        chain.markets.find(
          (m) =>
            m.underlying.id === underlyingParam ||
            m.underlying.symbol.toLowerCase() === underlyingParam
        ) ?? chain.markets[0];
      if (market) {
        const side: OptionSide =
          searchParams.get("side") === "PUT_SPREAD"
            ? "PUT_SPREAD"
            : "CALL_SPREAD";
        const expiryHours = Math.min(
          168,
          Math.max(1, Number(searchParams.get("expiryHours") ?? 24) || 24)
        );
        const targetMovePct = Math.min(
          25,
          Math.max(1.5, Number(searchParams.get("targetMovePct") ?? 5) || 5)
        );
        const budgetUsd = Math.min(
          5000,
          Math.max(5, Number(searchParams.get("budgetUsd") ?? 25) || 25)
        );
        customQuote = priceDefinedRiskSpread({
          underlying: market.underlying,
          spotPriceUsd: market.spotPriceUsd,
          realizedVolAnnual: market.realizedVolAnnual,
          side,
          expiryHours,
          targetMovePct,
          budgetUsd,
        });
      }
    }

    return NextResponse.json({
      attribution: "Data by CoinGecko API",
      supportedUnderlyings: OPTION_UNDERLYINGS.map((u) => u.symbol),
      chain,
      customQuote,
    });
  } catch (err) {
    logStepFailure("api:options_chain", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not load live Solana options chain") },
      { status: 500 }
    );
  }
}
