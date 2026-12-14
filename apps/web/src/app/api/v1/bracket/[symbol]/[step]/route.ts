import { market } from "@tokay/research";
import { bracketPlan, forwardStep } from "@/lib/bracket";

export const dynamic = "force-dynamic";

/** GET /api/v1/bracket/<symbol>/plan: the take-profit, stop and expiry a bracket must use, from the research. */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string; step: string }> }) {
  const { symbol, step } = await params;
  const m = market(symbol);
  if (!m || step !== "plan") return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(await bracketPlan(m.symbol));
}

/** POST /api/v1/bracket/<symbol>/<step>: one Jupiter Trigger step, signed by the user's wallet, forwarded with the server's key. */
export async function POST(req: Request, { params }: { params: Promise<{ symbol: string; step: string }> }) {
  const { symbol, step } = await params;
  const m = market(symbol);
  if (!m) return Response.json({ error: "unknown market" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return await forwardStep(step, m.symbol, body, req.headers.get("authorization"));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
