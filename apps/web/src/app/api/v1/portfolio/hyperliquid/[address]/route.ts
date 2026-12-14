import { hyperliquid } from "@/lib/venues";
import { runtime } from "@/lib/arena";

export const dynamic = "force-dynamic";

/**
 * A Hyperliquid account's open positions, read from the public info endpoint by
 * address (no keys, no trading), each next to Tokay's latest research decision.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  try {
    const acct = await hyperliquid().account(address);
    const latest = runtime()?.desk.latest;
    return Response.json({
      ...acct,
      readOnly: true,
      positions: acct.positions.map((p) => {
        const r = p.symbol ? latest?.get(p.symbol) : undefined;
        return { ...p, research: r ? { decision: r.decision, as_of: r.as_of, stop_loss: r.setup?.stop_loss ?? null, url: `/research/${r.symbol}` } : null };
      }),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: msg }, { status: /addresses are 0x/.test(msg) ? 400 : 503 });
  }
}
