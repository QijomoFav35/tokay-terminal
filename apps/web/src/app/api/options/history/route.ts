import { hourly, isListed } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** Last 48 hourly closes of the stock's Hyperliquid perp, for the price view on /trade. */
export async function GET(req: Request) {
  return respond(async () => {
    const symbol = new URL(req.url).searchParams.get("symbol") ?? "";
    if (!isListed(symbol)) return { points: [] };
    return { points: (await hourly(symbol)).slice(-48) };
  });
}
