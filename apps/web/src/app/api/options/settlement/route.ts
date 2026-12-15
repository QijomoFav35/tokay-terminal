import { isListed, signedSettlement, UserError } from "@/lib/options-server";
import { respond } from "../respond";
import { allow, clientIp } from "@/lib/guard";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Signed settlement price for an expiry, so anyone can settle. GET ?symbol=NVDAx&expiry=<unix seconds> */
export async function GET(req: Request) {
  if (!allow(`settlement:${clientIp(req)}`, 60, 60)) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") ?? "";
  const expiry = Number(u.searchParams.get("expiry"));
  return respond(async () => {
    if (!isListed(symbol) || !Number.isInteger(expiry)) throw new UserError("Give a listed symbol and a unix expiry.");
    return { symbol, expiry, ...(await signedSettlement(symbol, expiry)) };
  });
}
