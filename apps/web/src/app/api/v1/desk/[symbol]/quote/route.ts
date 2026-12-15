import { routeQuote } from "@/lib/desk";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/desk/<symbol>/quote?size=500
 * A Jupiter quote (no taker, so no transaction) to buy `size` USDC of the token,
 * and a quote to sell the same quantity back. Nothing is signed or sent.
 */
export async function GET(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const size = Number(new URL(req.url).searchParams.get("size"));
  try {
    return Response.json(await routeQuote(symbol, size, new URL(req.url).searchParams.get("refresh") === "1"));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
