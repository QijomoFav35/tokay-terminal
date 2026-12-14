/**
 * POST /api/v1/check  {"symbol":"METAx","size_usd":500,"loss_budget_usd":100}
 *
 * Paid with x402 V2 (exact scheme, USDC on the configured network). Without a
 * PAYMENT-SIGNATURE header the response is 402 with payment requirements.
 * With a valid payment the desk's full trade check runs, and only a delivered
 * result is settled. Nothing is ever signed or sent for the caller.
 */
import { market } from "@tokay/research";
import { adapterFor, paywall, respond, X402_NETWORK, CHECK_PRICE } from "@/lib/x402";
import { parseCheckRequest, runPaidCheck, type PaidCheckDeps } from "@/lib/paid-check";
import { serverCheck } from "@/lib/check";

export const dynamic = "force-dynamic";

type G = typeof globalThis & { __tokayPaidChecks?: PaidCheckDeps["seen"] };
const seen = () => ((globalThis as G).__tokayPaidChecks ??= new Map());

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const parsed = parseCheckRequest(body, (s) => market(s)?.symbol ?? null);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  let server;
  try {
    server = await paywall();
  } catch (e) {
    return Response.json({ error: `Payments unavailable: ${e instanceof Error ? e.message : e}` }, { status: 503 });
  }
  const url = new URL(req.url);
  const ctx = { adapter: adapterFor(req, body), path: url.pathname, method: "POST", paymentHeader: req.headers.get("payment-signature") ?? undefined };
  const result = await server.processHTTPRequest(ctx);
  if (result.type === "payment-error") return respond(result.response.status, result.response.headers, result.response.body, result.response.isHtml);
  if (result.type === "no-payment-required") return Response.json({ error: "route misconfigured" }, { status: 500 });

  const out = await runPaidCheck(ctx.paymentHeader ?? "", parsed, {
    compute: serverCheck,
    seen: seen(),
    network: X402_NETWORK,
    price: CHECK_PRICE,
    cancel: async (error) => { await result.cancellationDispatcher.cancel({ reason: "handler_failed", error, responseStatus: 503 }); },
    settle: async () => {
      const st = await server.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions, { request: ctx });
      if (!st.success) return { success: false, status: st.response.status, headers: { ...st.headers, ...st.response.headers }, body: st.response.body ?? { error: st.errorReason } };
      return { success: true, transaction: st.transaction, network: st.network, payer: st.payer ?? null, headers: st.headers };
    },
  });
  if (out.kind === "error") return respond(out.status, out.headers ?? {}, out.body);
  return Response.json({ ...out.output, payment: out.payment, replayed: out.replayed }, { headers: out.headers });
}
