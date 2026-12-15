import { CG, cached } from "@/lib/desk";
import { UNDERLYINGS } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

interface Row { market: string; symbol: string; funding_rate?: number | null; open_interest?: number | null }

/** Open interest and funding direction for a stock's perps, from CoinGecko /derivatives (60 s cache). Shown for context; no agent trades on it. */
export async function GET(req: Request) {
  return respond(async () => {
    const u = UNDERLYINGS.find((x) => x.symbol === new URL(req.url).searchParams.get("symbol"));
    if (!u) return { venues: [] };
    const rows = await cached("derivatives-full", 60, async () => {
      const r = await fetch(`${CG}/derivatives`, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
      return (await r.json()) as Row[];
    });
    const re = new RegExp(`^(XYZ:)?${u.underlying}(-?USDT?|-USD|-PERP)?$`);
    const venues = rows
      .filter((x) => re.test((x.symbol ?? "").toUpperCase()) && Number(x.open_interest) > 0)
      .map((x) => ({ venue: x.market.replace(/\s*\(Futures\)/, ""), openInterestUsd: Number(x.open_interest), funding: Number(x.funding_rate ?? 0) }));
    return { venues };
  });
}
