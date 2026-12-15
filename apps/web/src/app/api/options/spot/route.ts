import { mintCheck } from "@/lib/desk";
import { isListed } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** The xStock's Solana mint as CoinGecko lists it, checked on chain, for a spot swap link. */
export async function GET(req: Request) {
  return respond(async () => {
    const symbol = new URL(req.url).searchParams.get("symbol") ?? "";
    if (!isListed(symbol)) return { mint: null };
    const c = await mintCheck(symbol);
    return { mint: "error" in c || !c.ok ? null : c.mint };
  });
}
