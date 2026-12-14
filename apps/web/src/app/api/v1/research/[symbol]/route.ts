import { getResearch, stateNow } from "@/lib/research";
import { directionOf } from "@tokay/research";

export const dynamic = "force-dynamic";

/** Full research for one market: analysis, decision, setup levels, auditor findings and evidence. */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  try {
    const r = await getResearch(symbol);
    const now = stateNow(r);
    // The sealed-style fields are unchanged; the current state is added beside them.
    return Response.json({ ...r, direction: directionOf(r), eligibility_now: now.state, blockers_now: now.blockers });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: msg }, { status: /Unknown market/.test(msg) ? 404 : 503 });
  }
}
