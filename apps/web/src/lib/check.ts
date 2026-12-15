/**
 * The desk's trade check, run on the server for one request: the same
 * tradeCheck the desk page runs, fed with the same live inputs.
 */
import { tradeCheck, type CheckInput } from "@tokay/research/trade-check";
import { deskView, mintCheck, routeQuote } from "./desk";
import type { CheckOutput, CheckRequest } from "./paid-check";

export async function serverCheck(r: CheckRequest): Promise<CheckOutput> {
  return (await assessOrder(r)).output;
}

export async function assessOrder(r: CheckRequest) {
  const [view, mint] = await Promise.all([deskView(r.symbol), mintCheck(r.symbol)]);
  if (!view) throw new Error("unknown market");
  const direction = view.research?.direction ?? "none";
  let quote = null, quoteError: string | null = null;
  if (direction === "long") {
    try { quote = await routeQuote(r.symbol, r.sizeUsd, true); } catch (e) { quoteError = e instanceof Error ? e.message : String(e); }
  }
  if ("error" in mint) quoteError ??= mint.error;
  const now = Math.floor(Date.now() / 1000);
  const input: CheckInput = {
    view: { symbol: r.symbol, direction, shared: view.shared, setup: view.research?.setup ?? null, reference: view.reference, researchAsOf: view.research?.as_of_unix ?? null },
      fairValue: view.fairValue ?? null,
    sizeUsd: r.sizeUsd, budgetUsd: r.budgetUsd, quote, quoteError, mint: "error" in mint ? null : mint, now,
  };
  const check = tradeCheck(input);
  const output: CheckOutput = {
    request: r,
    checked_at: new Date(now * 1000).toISOString(),
    check,
    evidence: {
      reference: view.reference, research_as_of: view.research?.as_of ?? null, decision: view.research?.decision ?? null,
      setup: view.research?.setup ?? null, shared: view.shared, mint, quote, quote_error: quoteError,
      sources: view.candles.sources,
    },
    execution_authorized: false,
  };
  return { output, input, expires: view.research?.setup?.expires_unix };
}
