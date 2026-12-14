import { runtime } from "@/lib/arena";
import { sha256Hex } from "@tokay/backtest";

export const dynamic = "force-dynamic";

/** The exact research snapshot whose SHA-256 was sealed on-chain. Hash the body to check it. */
export async function GET(_req: Request, { params }: { params: Promise<{ sha: string }> }) {
  const { sha } = await params;
  if (!/^[0-9a-f]{64}$/.test(sha)) return Response.json({ error: "bad hash" }, { status: 400 });
  const json = await runtime()?.store.get(sha);
  if (!json) return Response.json({ error: "Snapshot not stored on this server (it restarts with an empty disk)" }, { status: 404 });
  return new Response(json, { headers: { "content-type": "application/json", "x-sha256": sha256Hex(json) } });
}
