import { positions } from "@/lib/options-server";
import { respond } from "../respond";
import { allow, clientIp } from "@/lib/guard";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Positions read from chain. GET ?wallet=<address> for one wallet, or none for the latest 50. */
export async function GET(req: Request) {
  if (!allow(`positions:${clientIp(req)}`, 30, 60)) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  const wallet = new URL(req.url).searchParams.get("wallet") ?? undefined;
  return respond(async () => {
    const all = await positions(wallet);
    return {
      positions: all.slice(0, wallet ? 200 : 50).map((p) => ({ ...p, address: p.address.toBase58(), pool: p.pool.toBase58(), buyer: p.buyer.toBase58(), quoteId: p.quoteId.toString() })),
      total: all.length,
    };
  });
}
