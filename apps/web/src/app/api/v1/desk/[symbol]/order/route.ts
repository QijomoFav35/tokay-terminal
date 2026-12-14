import { market } from "@tokay/research";
import { buildBuy, SwapError } from "@/lib/swap";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/desk/<symbol>/order {"size_usd":500,"loss_budget_usd":100,"taker":"<wallet>"}
 * An unsigned Jupiter buy for the user's own wallet to sign, built only when the
 * trade check clears this exact order. Tokay never signs or holds anything.
 */
export async function POST(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const m = market((await params).symbol);
  if (!m) return Response.json({ error: "unknown market" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return Response.json(await buildBuy(m.symbol, Number(b.size_usd), Number(b.loss_budget_usd), String(b.taker ?? "")));
  } catch (e) {
    if (e instanceof SwapError) return Response.json({ error: e.message, detail: e.detail ?? null }, { status: e.status });
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
