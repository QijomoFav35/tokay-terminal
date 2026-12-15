import { UNDERLYINGS, spot } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** Listed stocks with the live price of the real share. */
export async function GET() {
  return respond(async () => ({
    markets: await Promise.all(UNDERLYINGS.map(async (u) => ({ ...u, spot: await spot(u.symbol).catch(() => null) }))),
  }));
}
