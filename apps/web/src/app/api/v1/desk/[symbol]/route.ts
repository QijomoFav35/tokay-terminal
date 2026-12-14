import { deskView, mintCheck } from "@/lib/desk";

export const dynamic = "force-dynamic";

/** Everything the trade desk shows for one market: research, shared state, candles, sealed records, mint check. Read-only. */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const [view, mint] = await Promise.all([deskView(symbol), mintCheck(symbol)]);
  if (!view) return Response.json({ error: "unknown market" }, { status: 404 });
  return Response.json({ ...view, mint });
}
