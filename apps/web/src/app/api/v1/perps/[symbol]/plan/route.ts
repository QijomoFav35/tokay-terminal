import { market } from "@tokay/research";
import { perpPlan } from "@/lib/perps";

export const dynamic = "force-dynamic";

/** POST /api/v1/perps/<symbol>/plan {"user":"0x...","size_usd":500,"loss_budget_usd":100}: the exact Hyperliquid short to sign, or why there is none. */
export async function POST(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const m = market((await params).symbol);
  if (!m) return Response.json({ error: "unknown market" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return Response.json(await perpPlan(m.symbol, String(b.user ?? ""), Number(b.size_usd), Number(b.loss_budget_usd)));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
