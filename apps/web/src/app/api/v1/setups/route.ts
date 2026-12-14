/**
 * POST /api/v1/setups  {"symbol":"NVDAx"}
 *
 * Paid with x402 V2 (exact scheme, USDC on Solana devnet). Without a
 * PAYMENT-SIGNATURE header the response is 402 with a PAYMENT-REQUIRED header.
 * With a valid payment: fresh research is computed for the symbol, and only if
 * it succeeds is the payment settled. The response carries the PAYMENT-RESPONSE
 * header, the research and a receipt that retrieves it again later.
 */
import { market } from "@tokay/research";
import { runtime } from "@/lib/arena";
import { adapterFor, paywall, respond, X402_NETWORK, SETUP_PRICE } from "@/lib/x402";
import { receiptStore } from "@/lib/receipts";
import { runPaidSetup } from "@/lib/paid-flow";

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

  // Payment verified (not yet settled). The flow stores a pending receipt before settling.
  const paymentHeader = ctx.paymentHeader ?? "";
  const out = await runPaidSetup(paymentHeader, {
    research: () => rt.desk.research(m.symbol),
    saveSnapshot: (r) => rt.desk.saveSnapshot(r, true),
    receipts: receiptStore(),
    network: X402_NETWORK,
    price: SETUP_PRICE,
    cancel: async (reason, error) => {
      await result.cancellationDispatcher.cancel({ reason, error, responseStatus: 503 });
    },
    settle: async () => {
      const st = await server.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions, { request: ctx });
      if (!st.success) return { success: false, status: st.response.status, headers: { ...st.headers, ...st.response.headers }, body: st.response.body ?? { error: st.errorReason } };
      return { success: true, transaction: st.transaction, network: st.network, payer: st.payer ?? null, headers: st.headers };
    },
  });
  if (out.kind === "error") return respond(out.status, out.headers ?? {}, out.body);
  return Response.json({ receipt: out.record.receipt, research: out.record.research, replayed: out.replayed }, { headers: out.headers });
}
