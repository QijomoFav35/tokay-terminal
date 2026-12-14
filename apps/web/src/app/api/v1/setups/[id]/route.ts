import { loadReceipt } from "@/lib/receipts";

export const dynamic = "force-dynamic";

/** GET /api/v1/setups/<receipt_id>: a paid result again, for whoever holds the receipt id. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadReceipt(id);
  return r ? Response.json(r) : Response.json({ error: "No result for this receipt on this server" }, { status: 404 });
}
