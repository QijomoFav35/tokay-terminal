import { isListed, signedSettlement, UserError } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** Signed settlement price for an expiry, so anyone can settle. GET ?symbol=NVDAx&expiry=<unix seconds> */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") ?? "";
  const expiry = Number(u.searchParams.get("expiry"));
  return respond(async () => {
    if (!isListed(symbol) || !Number.isInteger(expiry)) throw new UserError("Give a listed symbol and a unix expiry.");
    return { symbol, expiry, ...(await signedSettlement(symbol, expiry)) };
  });
}
