import { hyperliquid } from "@/lib/venues";

export const dynamic = "force-dynamic";

/** Hyperliquid perps that track a Tokay market: mark, oracle, funding, open interest, volume. Read-only. */
export async function GET() {
  try {
    return Response.json({ venue: "hyperliquid", readOnly: true, instruments: await hyperliquid().instruments() });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 503 });
  }
}
