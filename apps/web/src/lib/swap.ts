/**
 * Building and landing a user-signed buy. See execution.ts for the guards.
 */
import { USDC, JUP, mintCheck, exitForOrder } from "./desk";
import { finalAssessment } from "@tokay/research/trade-check";
import { assessOrder } from "./check";
import { isPubkey, verifyOrder, verifySigned, type Issued, type JupTakerOrder } from "./execution";

const ORDER_TTL_SECS = 30;
type G = typeof globalThis & { __tokayIssued?: Map<string, Issued> };
const issued = () => ((globalThis as G).__tokayIssued ??= new Map());

const jupHeaders = (): Record<string, string> => (process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : {});

export class SwapError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) { super(message); }
}

export async function buildBuy(symbol: string, sizeUsd: number, budgetUsd: number, taker: string) {
  if (!isPubkey(taker)) throw new SwapError(400, "taker must be a Solana wallet address");
  if (!(sizeUsd >= 1) || sizeUsd > 100_000) throw new SwapError(400, "size_usd must be between 1 and 100,000 USDC");
  const size = Math.round(sizeUsd * 100) / 100;
  const { output: out, input, expires } = await assessOrder({ symbol, sizeUsd: size, budgetUsd });
  if (out.check.state !== "fits_budget" || !out.check.numbers)
    throw new SwapError(409, "The trade check does not clear this order, so it cannot be built.", { state: out.check.state, blockers: out.check.blockers });
  const mc = await mintCheck(symbol);
  if ("error" in mc || !mc.ok) throw new SwapError(409, "The token mint did not pass its check.");
  if (mc.mint !== input.mint?.mint || mc.multiplier !== input.mint.multiplier || mc.decimals !== input.mint.decimals)
    throw new SwapError(409, "Mint details changed. Refresh the market.");
  const inAmountRaw = BigInt(Math.round(size * 10 ** USDC.decimals));
  const url = `${JUP}/order?inputMint=${USDC.mint}&outputMint=${mc.mint}&amount=${inAmountRaw}&taker=${taker}`;
  const res = await fetch(url, { headers: jupHeaders(), cache: "no-store", signal: AbortSignal.timeout(15_000) });
  const o = (await res.json().catch(() => ({}))) as JupTakerOrder;
  if (!res.ok && !o.errorMessage) throw new SwapError(502, `Jupiter /order ${res.status}`);
  let v;
  try {
    v = verifyOrder(o, { taker, inputMint: USDC.mint, outputMint: mc.mint, inAmountRaw, checkedQtyUi: out.check.numbers.quantity, decimals: mc.decimals, multiplier: mc.multiplier });
  } catch (e) {
    throw new SwapError(409, e instanceof Error ? e.message : String(e));
  }
  const minimum = v.minTokenOutUi;
  if (!minimum || !o.otherAmountThreshold || !o.outAmount || minimum > v.tokenOutUi || !expires)
    throw new SwapError(409, "Missing or invalid minimum output or setup expiry.");
  const expectedExit = await exitForOrder(mc.mint, o.outAmount);
  const minExit = o.otherAmountThreshold === o.outAmount ? expectedExit : await exitForOrder(mc.mint, o.otherAmountThreshold);
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = Math.min(expires, input.quote!.fetchedAt + ORDER_TTL_SECS, input.view.reference!.time + 600, input.view.researchAsOf! + 1800);
  const expected = finalAssessment(input, v.tokenOutUi, expectedExit, now);
  const worst = finalAssessment(input, minimum, minExit, now);
  if (expiresAt <= now || !expected || !worst)
    throw new SwapError(409, "Order or minimum output no longer clears this setup and budget. Requote.");
  const review = { loss: worst.lossAtStop, netRR: worst.target.netRR };

  for (const [k, x] of issued()) if (x.expiresAt < now) issued().delete(k);
  issued().set(v.requestId, { taker, symbol, messageSha256: v.messageSha256, expiresAt, lastValidBlockHeight: v.lastValidBlockHeight });
  return {
    requestId: v.requestId, transaction: v.transaction, expiresAt, review,
    summary: { symbol, mint: mc.mint, usdcIn: size, tokenOutUi: v.tokenOutUi, minTokenOutUi: v.minTokenOutUi },
    check: out.check,
  };
}

export async function executeBuy(requestId: string, signedTransaction: string) {
  const rec = issued().get(requestId);
  try {
    verifySigned(signedTransaction, rec, Math.floor(Date.now() / 1000));
  } catch (e) {
    throw new SwapError(409, e instanceof Error ? e.message : String(e));
  }
  const res = await fetch(`${JUP}/execute`, {
    method: "POST", headers: { "content-type": "application/json", ...jupHeaders() }, cache: "no-store",
    body: JSON.stringify({ signedTransaction, requestId, ...(rec!.lastValidBlockHeight ? { lastValidBlockHeight: rec!.lastValidBlockHeight } : {}) }),
    signal: AbortSignal.timeout(60_000),
  });
  const r = (await res.json().catch(() => ({}))) as { status?: string; signature?: string; code?: number; error?: string; inputAmountResult?: string; outputAmountResult?: string };
  if (r.status === "Success") issued().delete(requestId); // a retried execute after success is not needed
  return { ok: r.status === "Success", status: r.status ?? `HTTP ${res.status}`, signature: r.signature ?? null, code: r.code ?? null, error: r.error ?? null, inputAmountResult: r.inputAmountResult ?? null, outputAmountResult: r.outputAmountResult ?? null, symbol: rec!.symbol };
}
