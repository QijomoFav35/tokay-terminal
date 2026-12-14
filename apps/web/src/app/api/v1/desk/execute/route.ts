import { executeBuy, SwapError } from "@/lib/swap";

export const dynamic = "force-dynamic";

/** POST /api/v1/desk/execute {"requestId":"...","signedTransaction":"<base64>"}: lands a buy this server issued, signed by the user's wallet. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof b.requestId !== "string" || typeof b.signedTransaction !== "string") return Response.json({ error: "requestId and signedTransaction are required" }, { status: 400 });
  try {
    return Response.json(await executeBuy(b.requestId, b.signedTransaction));
  } catch (e) {
    if (e instanceof SwapError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
