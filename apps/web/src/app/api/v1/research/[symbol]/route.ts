import { getResearch } from "@/lib/research";

export const dynamic = "force-dynamic";

/** Full research for one market: analysis, decision, setup levels, auditor findings and evidence. */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  try {
    return Response.json(await getResearch(symbol));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: msg }, { status: /Unknown market/.test(msg) ? 404 : 503 });
  }
}
