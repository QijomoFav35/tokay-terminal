import { MARKETS } from "@tokay/research";
import { runtime } from "@/lib/arena";

export const dynamic = "force-dynamic";

/** Supported markets and the latest research decision for each (no levels). */
export function GET() {
  const latest = runtime()?.desk.latest;
  return Response.json({
    source: "CoinGecko API",
    markets: MARKETS.map((m) => {
      const r = latest?.get(m.symbol);
      return {
        ...m,
        latest: r ? { decision: r.decision, as_of: r.as_of, price: r.reference_price, change24hPct: r.analysis.change24hPct, dailyTrend: r.analysis.daily.trend } : null,
      };
    }),
  });
}
