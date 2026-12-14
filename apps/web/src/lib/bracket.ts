/**
 * Bracket exits on Jupiter Trigger API v2: one OCO order (take-profit + stop-loss
 * sharing one deposit) selling the bought token for USDC. The user's wallet
 * signs the auth message and the deposit; Tokay never holds keys or funds.
 *
 * The Jupiter API key stays on this server, so the browser talks to a narrow
 * forwarder that allows only the steps below, and the create step is checked:
 * the take-profit and stop must be the research's own target and stop for
 * that market, the token must be the verified mint, and the order cannot
 * outlive the setup.
 */
import bs58 from "bs58";
import { USDC, deskView, mintCheck } from "./desk";

export const TRIGGER = process.env.JUPITER_TRIGGER_URL ?? "https://api.jup.ag/trigger/v2";

export interface BracketPlan {
  available: boolean;
  reason?: string;
  symbol: string;
  mint?: string;
  decimals?: number;
  multiplier?: number;
  tpPriceUsd?: number;
  slPriceUsd?: number;
  expiresAtMs?: number;
}

export interface CreateBody {
  orderType?: unknown; depositRequestId?: unknown; depositSignedTx?: unknown; userPubkey?: unknown;
  inputMint?: unknown; inputAmount?: unknown; outputMint?: unknown; triggerMint?: unknown; expiresAt?: unknown;
  tpPriceUsd?: unknown; slPriceUsd?: unknown; tpSlippageBps?: unknown; slSlippageBps?: unknown;
}

/** Throws a plain reason unless the OCO order matches the plan exactly. Pure. */
export function checkCreate(b: CreateBody, plan: BracketPlan, usdcMint: string, nowMs: number): void {
  if (!plan.available) throw new Error(plan.reason ?? "No bracket for this market now.");
  if (b.orderType !== "oco") throw new Error("Only OCO brackets are built here.");
  if (b.inputMint !== plan.mint || b.triggerMint !== plan.mint) throw new Error("The bracket must sell the verified token.");
  if (b.outputMint !== usdcMint) throw new Error("The bracket must sell into USDC.");
  if (b.tpPriceUsd !== plan.tpPriceUsd || b.slPriceUsd !== plan.slPriceUsd) throw new Error("Take-profit and stop must be the research's own target and stop.");
  if (typeof b.expiresAt !== "number" || b.expiresAt <= nowMs || b.expiresAt > (plan.expiresAtMs ?? 0)) throw new Error("The bracket must expire in the future and no later than the setup.");
  if (typeof b.inputAmount !== "string" || !/^[1-9][0-9]*$/.test(b.inputAmount)) throw new Error("inputAmount must be a positive whole number of raw units.");
  for (const k of ["depositRequestId", "depositSignedTx", "userPubkey"] as const) if (typeof b[k] !== "string" || !(b[k] as string).length) throw new Error(`${k} is required.`);
  for (const k of ["tpSlippageBps", "slSlippageBps"] as const) {
    const v = b[k];
    if (v !== undefined && (typeof v !== "number" || v < 0 || v > 3000)) throw new Error(`${k} must be 0–3000 bps.`);
  }
}

/** The steps the browser may reach through this server, with their Jupiter paths. */
export const STEPS: Record<string, { method: "GET" | "POST"; path: string; auth: boolean }> = {
  challenge: { method: "POST", path: "/auth/challenge", auth: false },
  verify: { method: "POST", path: "/auth/verify", auth: false },
  vault: { method: "GET", path: "/vault", auth: true },
  register: { method: "GET", path: "/vault/register", auth: true },
  craft: { method: "POST", path: "/deposit/craft", auth: true },
  create: { method: "POST", path: "/orders/price", auth: true },
};

// ---------------------------------------------------------------- server side


export async function bracketPlan(symbol: string): Promise<BracketPlan> {
  if (!process.env.JUPITER_API_KEY) return { available: false, symbol, reason: "Brackets need a Jupiter API key on this server (JUPITER_API_KEY)." };
  const [view, mc] = await Promise.all([deskView(symbol), mintCheck(symbol)]);
  const r = view?.research;
  if (!r || r.direction !== "long" || !r.setup?.targets.length) return { available: false, symbol, reason: "Brackets follow a long research setup; this market has none now." };
  if ("error" in mc || !mc.ok) return { available: false, symbol, reason: "The token mint did not pass its check." };
  return {
    available: true, symbol, mint: mc.mint, decimals: mc.decimals, multiplier: mc.multiplier,
    tpPriceUsd: r.setup.targets[0].price, slPriceUsd: r.setup.stop_loss, expiresAtMs: r.setup.expires_unix * 1000,
  };
}

/** Forwards one allowed step to Jupiter with the server's key. */
export async function forwardStep(step: string, symbol: string, body: Record<string, unknown>, authorization: string | null): Promise<Response> {
  const s = STEPS[step];
  if (!s) return Response.json({ error: "unknown step" }, { status: 404 });
  const key = process.env.JUPITER_API_KEY;
  if (!key) return Response.json({ error: "Brackets need a Jupiter API key on this server (JUPITER_API_KEY)." }, { status: 503 });
  if (s.auth && !authorization?.startsWith("Bearer ")) return Response.json({ error: "Sign in with your wallet first." }, { status: 401 });

  let out: Record<string, unknown> | undefined = body;
  if (step === "challenge") out = { walletPubkey: body.walletPubkey, type: "message" };
  if (step === "verify") {
    if (typeof body.signatureB64 !== "string") return Response.json({ error: "signatureB64 is required" }, { status: 400 });
    out = { type: "message", walletPubkey: body.walletPubkey, signature: bs58.encode(Buffer.from(body.signatureB64, "base64")), authMode: "access_refresh" };
  }
  if (step === "craft" || step === "create") {
    const plan = await bracketPlan(symbol);
    if (!plan.available) return Response.json({ error: plan.reason }, { status: 409 });
    if (step === "craft") {
      if (body.inputMint !== plan.mint || body.outputMint !== USDC.mint || body.orderType !== "price" || body.orderSubType !== "oco")
        return Response.json({ error: "The deposit must be the verified token, into USDC, for an OCO price order." }, { status: 409 });
    } else {
      try { checkCreate(body, plan, USDC.mint, Date.now()); } catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 409 }); }
    }
  }
  const res = await fetch(TRIGGER + s.path, {
    method: s.method, cache: "no-store", signal: AbortSignal.timeout(30_000),
    headers: { "x-api-key": key, ...(s.method === "POST" ? { "content-type": "application/json" } : {}), ...(s.auth && authorization ? { authorization } : {}) },
    body: s.method === "POST" ? JSON.stringify(out) : undefined,
  });
  const text = await res.text();
  if (step === "craft" && res.ok) {
    const j = JSON.parse(text) as { mint?: string; amount?: string };
    if (j.mint !== body.inputMint || String(j.amount) !== String(body.amount)) return Response.json({ error: "Jupiter's deposit does not match the request; not shown for signing." }, { status: 502 });
  }
  return new Response(text, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } });
}
