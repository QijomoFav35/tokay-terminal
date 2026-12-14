import { SOLANA_DEVNET_CAIP2 } from "@tokay/arena-client";
/**
 * x402 V2 paywall for paid research, using the framework-independent
 * @x402/core resource server and the @x402/svm exact scheme, verified and
 * settled through an x402 facilitator on Solana devnet.
 *
 * Charging rule: the payment is verified first, the research is computed, and
 * only a delivered result is settled. If the research fails, nothing settles.
 */
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer, type HTTPAdapter } from "@x402/core/server";
import { ExactSvmScheme } from "@x402/svm/exact/server";
import { runtime } from "./arena";

export const X402_NETWORK = (process.env.X402_NETWORK ?? SOLANA_DEVNET_CAIP2) as `${string}:${string}`; // Solana devnet by default (CAIP-2)
export const X402_FACILITATOR = process.env.X402_FACILITATOR_URL ?? "https://x402.org/facilitator";
export const SETUP_PRICE = process.env.X402_SETUP_PRICE ?? "$0.01";
export const CHECK_PRICE = process.env.X402_CHECK_PRICE ?? "$0.005";

type G = typeof globalThis & { __tokayX402?: Promise<x402HTTPResourceServer> };

/** Payments go to X402_PAY_TO, or by default to the arena wallet (its public key only). */
function payTo(): string {
  if (process.env.X402_PAY_TO) return process.env.X402_PAY_TO;
  const owner = runtime()?.chain.operator.publicKey.toBase58();
  if (!owner) throw new Error("No payment recipient: set X402_PAY_TO or AGENT_WALLET_SECRET");
  return owner;
}

/** One initialized resource server per process. */
export function paywall(): Promise<x402HTTPResourceServer> {
  const g = globalThis as G;
  if (!g.__tokayX402) {
    g.__tokayX402 = (async () => {
      const facilitator = new HTTPFacilitatorClient({ url: X402_FACILITATOR });
      const core = new x402ResourceServer(facilitator).register(X402_NETWORK, new ExactSvmScheme());
      const http = new x402HTTPResourceServer(core, {
        "POST /api/v1/setups": {
          accepts: { scheme: "exact", price: SETUP_PRICE, network: X402_NETWORK, payTo: payTo(), maxTimeoutSeconds: 120 },
          description: "Fresh Tokay research and trade setup for one market (long, short, conditional or no-trade, with entry, stop and targets)",
          mimeType: "application/json",
          serviceName: "Tokay Terminal",
        },
        "POST /api/v1/check": {
          accepts: { scheme: "exact", price: CHECK_PRICE, network: X402_NETWORK, payTo: payTo(), maxTimeoutSeconds: 120 },
          description: "Pre-trade check for one order: research state, live Jupiter route cost, Token-2022 mint audit, exact reward/risk gate and loss-budget sizing",
          mimeType: "application/json",
          serviceName: "Tokay Terminal",
        },
      });
      await http.initialize();
      return http;
    })().catch((e) => {
      (globalThis as G).__tokayX402 = undefined; // retry on the next request
      throw e;
    });
  }
  return g.__tokayX402;
}

export function adapterFor(req: Request, body: unknown): HTTPAdapter {
  const url = new URL(req.url);
  return {
    getHeader: (n) => req.headers.get(n) ?? undefined,
    getMethod: () => req.method,
    getPath: () => url.pathname,
    getUrl: () => req.url,
    getAcceptHeader: () => req.headers.get("accept") ?? "*/*",
    getUserAgent: () => req.headers.get("user-agent") ?? "",
    getQueryParams: () => Object.fromEntries(url.searchParams),
    getQueryParam: (n) => url.searchParams.get(n) ?? undefined,
    getBody: () => body,
  };
}

export function respond(status: number, headers: Record<string, string>, body: unknown, isHtml?: boolean): Response {
  if (isHtml && typeof body === "string") return new Response(body, { status, headers: { ...headers, "content-type": "text/html" } });
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}
