import { strikeGrid } from "@tokay/options";
import { EXPIRIES, UserError, isListed, price, spot } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** Every listed contract for one stock, priced now (unsigned; for display). GET ?symbol=NVDAx&size=1 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") ?? "";
  const size = Number(u.searchParams.get("size") ?? "1");
  return respond(async () => {
    if (!isListed(symbol)) throw new UserError("That stock is not listed.");
    const s = await spot(symbol);
    if (!s) throw new UserError("No live price for this stock right now.");
    const strikes = strikeGrid(s.usd);
    const rows = await Promise.all(EXPIRIES.flatMap((e) => strikes.flatMap((k) => (["call", "put"] as const).map((side) =>
      price(symbol, side, k, e, size).then((q) => q, (err: Error) => ({ error: err.message, side, strike: k, expiryKind: e }))))));
    return { symbol, spot: s, strikes, contracts: rows };
  });
}
