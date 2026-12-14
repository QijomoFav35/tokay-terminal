/**
 * POST /api/v1/setups  {"symbol":"NVDAx"}
 *
 * Paid with x402 V2 (exact scheme, USDC on Solana devnet). Without a
 * PAYMENT-SIGNATURE header the response is 402 with a PAYMENT-REQUIRED header.
 * With a valid payment: fresh research is computed for the symbol, and only if
 * it succeeds is the payment settled. The response carries the PAYMENT-RESPONSE
 * header, the research and a receipt that retrieves it again later.
 */
import { randomBytes } from "node:crypto";
import { market } from "@tokay/research";
import { runtime } from "@/lib/arena";
import { adapterFor, paywall, respond, X402_NETWORK, SETUP_PRICE } from "@/lib/x402";
import { saveReceipt } from "@/lib/receipts";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { symbol?: unknown };
  const m = typeof body.symbol === "string" ? market(body.symbol) : undefined;
  // Validate before any payment, so a bad request is never charged.
  if (!m) return Response.json({ error: "symbol must be one of the markets at /api/v1/markets" }, { status: 400 });
  const rt = runtime();
  if (!rt) return Response.json({ error: "Research is not configured on this server" }, { status: 503 });

  let server;
  try {
    server = await paywall();
  } catch (e) {
    return Response.json({ error: `Payments unavailable: ${e instanceof Error ? e.message : e}` }, { status: 503 });
  }
  const adapter = adapterFor(req, body);
  const url = new URL(req.url);
  const ctx = { adapter, path: url.pathname, method: "POST", paymentHeader: req.headers.get("payment-signature") ?? undefined };
  const result = await server.processHTTPRequest(ctx);
  if (result.type === "payment-error") return respond(result.response.status, result.response.headers, result.response.body, result.response.isHtml);
  if (result.type === "no-payment-required") return Response.json({ error: "route misconfigured" }, { status: 500 });

  // Payment verified (not yet settled). Produce the research; settle only on success.
  let research;
  try {
    research = await rt.desk.research(m.symbol);
  } catch (e) {
    await result.cancellationDispatcher.cancel({ reason: "handler_failed", error: e, responseStatus: 503 }).catch(() => undefined);
    return Response.json({ error: `Research failed, you were not charged: ${e instanceof Error ? e.message : e}` }, { status: 503 });
  }

  const settle = await server.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions, { request: ctx });
  if (!settle.success) {
    return respond(settle.response.status, { ...settle.headers, ...settle.response.headers }, settle.response.body ?? { error: settle.errorReason });
  }
  const snapshotSha256 = await rt.desk.saveSnapshot(research);
  const receipt = {
    receipt_id: randomBytes(16).toString("hex"),
    setup_id: research.setup_id,
    symbol: research.symbol,
    snapshot_sha256: snapshotSha256,
    paid: { network: settle.network ?? X402_NETWORK, transaction: settle.transaction, payer: settle.payer ?? null, price: SETUP_PRICE },
    created_at: new Date().toISOString(),
  };
  await saveReceipt(receipt, research);
  return Response.json({ receipt, research }, { headers: settle.headers });
}
