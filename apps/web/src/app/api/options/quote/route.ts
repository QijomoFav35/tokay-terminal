import { signedQuote, UserError } from "@/lib/options-server";
import { respond } from "../respond";
import { allow, clientIp } from "@/lib/guard";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** A signed quote for one wallet, valid 30 seconds. POST { symbol, side, strike, expiry, size, buyer } */
export async function POST(req: Request) {
  if (!allow(`quote:${clientIp(req)}`, 60, 60)) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  return respond(async () => {
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b) throw new UserError("Send a JSON body.");
    const side = b.side === "call" || b.side === "put" ? b.side : null;
    const expiry = b.expiry === "1h" || b.expiry === "1d" ? b.expiry : null;
    if (!side || !expiry) throw new UserError("side must be call or put; expiry must be 1h or 1d.");
    return signedQuote({ symbol: String(b.symbol ?? ""), side, strike: Number(b.strike), expiry, size: Number(b.size ?? 1), buyer: String(b.buyer ?? "") });
  });
}
