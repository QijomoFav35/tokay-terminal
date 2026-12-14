/**
 * The paid Trade check: the desk's full pre-trade verdict (research state,
 * live Jupiter route cost, Token-2022 mint audit, exact R gate, sizing) sold
 * per request over x402, so an outside bot can check a trade before it signs.
 *
 * Charging rule, same as paid setups: the payment is verified first, the check
 * is computed, and only a delivered result is settled. A failed check is never
 * charged. A retry with the same payment returns the same result and never
 * settles twice.
 */
import { createHash } from "node:crypto";
import type { CheckResult } from "@tokay/research/trade-check";

export interface CheckRequest {
  symbol: string;
  sizeUsd: number;
  budgetUsd: number;
}

export interface CheckOutput {
  request: CheckRequest;
  checked_at: string;
  check: CheckResult;
  /** What the verdict rests on, so the buyer can audit it. */
  evidence: Record<string, unknown>;
  execution_authorized: false;
}

export type Settle =
  | { success: true; transaction: string; network?: string; payer?: string | null; headers?: Record<string, string> }
  | { success: false; status: number; headers?: Record<string, string>; body: unknown };

export interface PaidCheckDeps {
  compute(r: CheckRequest): Promise<CheckOutput>;
  settle(): Promise<Settle>;
  cancel(error: unknown): Promise<void>;
  /** Per-payment memory, so a retried payment returns its result without settling again. */
  seen: Map<string, { output: CheckOutput; payment: PaidInfo }>;
  network: string;
  price: string;
}

export interface PaidInfo { network: string; transaction: string; payer: string | null; price: string }

export type PaidCheckOutcome =
  | { kind: "ok"; output: CheckOutput; payment: PaidInfo; replayed: boolean; headers?: Record<string, string> }
  | { kind: "error"; status: number; body: unknown; headers?: Record<string, string> };

export const paymentKey = (header: string) => createHash("sha256").update(header, "utf8").digest("hex").slice(0, 32);

/** Validates input before any payment is looked at, so a bad request is never charged. */
export function parseCheckRequest(body: unknown, isMarket: (s: string) => string | null): CheckRequest | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const symbol = typeof b.symbol === "string" ? isMarket(b.symbol) : null;
  if (!symbol) return { error: "symbol must be one of the markets at /api/v1/markets" };
  const sizeUsd = Number(b.size_usd), budgetUsd = Number(b.loss_budget_usd);
  if (!Number.isFinite(sizeUsd) || sizeUsd <= 0 || sizeUsd > 1_000_000) return { error: "size_usd must be a positive number of USDC up to 1,000,000" };
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd > sizeUsd) return { error: "loss_budget_usd must be positive and no larger than size_usd" };
  return { symbol, sizeUsd, budgetUsd };
}

export async function runPaidCheck(paymentHeader: string, req: CheckRequest, d: PaidCheckDeps): Promise<PaidCheckOutcome> {
  const key = paymentKey(paymentHeader);
  const prior = d.seen.get(key);
  if (prior) return { kind: "ok", output: prior.output, payment: prior.payment, replayed: true };

  let output: CheckOutput;
  try {
    output = await d.compute(req);
  } catch (e) {
    await d.cancel(e).catch(() => undefined);
    return { kind: "error", status: 503, body: { error: `The check failed, you were not charged: ${e instanceof Error ? e.message : e}` } };
  }

  let st: Settle;
  try {
    st = await d.settle();
  } catch (e) {
    return { kind: "error", status: 502, body: { error: `Settlement outcome unknown: ${e instanceof Error ? e.message : e}` } };
  }
  if (!st.success) return { kind: "error", status: st.status, body: st.body, headers: st.headers };

  const payment: PaidInfo = { network: st.network ?? d.network, transaction: st.transaction, payer: st.payer ?? null, price: d.price };
  d.seen.set(key, { output, payment });
  if (d.seen.size > 5000) d.seen.delete(d.seen.keys().next().value as string);
  return { kind: "ok", output, payment, replayed: false, headers: st.headers };
}
