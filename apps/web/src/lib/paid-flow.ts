/**
 * The paid-setup flow, with the payment parts injected so it can be tested
 * with a mocked facilitator and disposable storage.
 *
 * Order of operations, chosen so no paid buyer is ever left without a result:
 *   1. research is produced and its snapshot stored and read back;
 *   2. a PENDING receipt (with the research) is written before settlement.
 *      If that write fails, the payment is cancelled: not charged;
 *   3. settlement runs. Failure marks the receipt not_charged;
 *   4. success marks it paid. If that final write fails, the pending record
 *      still holds the research, so the buyer can recover it.
 *
 * The receipt id is the first 32 hex of SHA-256(PAYMENT-SIGNATURE header). A
 * buyer whose connection dropped after settlement can recompute it from the
 * header they sent, and a retry with the same payment never settles twice.
 */
import { createHash } from "node:crypto";
import type { Research } from "@tokay/research";

export type ReceiptStatus = "pending" | "paid" | "not_charged";

export interface ReceiptRecord {
  receipt: {
    receipt_id: string;
    status: ReceiptStatus;
    setup_id: string;
    symbol: string;
    snapshot_sha256: string;
    paid: { network: string; transaction: string | null; payer: string | null; price: string } | null;
    created_at: string;
    updated_at: string;
    note?: string;
  };
  research: Research;
}

export interface ReceiptStore {
  get(id: string): Promise<ReceiptRecord | null>;
  put(rec: ReceiptRecord): Promise<void>;
}

export type SettleResult =
  | { success: true; transaction: string; network?: string; payer?: string | null; headers?: Record<string, string> }
  | { success: false; status: number; headers?: Record<string, string>; body: unknown };

export interface PaidDeps {
  research(): Promise<Research>;
  /** Stores the canonical snapshot and reads it back; throws if it is not durable. */
  saveSnapshot(r: Research): Promise<string>;
  receipts: ReceiptStore;
  settle(): Promise<SettleResult>;
  cancel(reason: "handler_failed" | "settlement_preflight_failed", error: unknown): Promise<void>;
  network: string;
  price: string;
  now?: () => Date;
}

export type PaidOutcome =
  | { kind: "ok"; status: 200; record: ReceiptRecord; headers?: Record<string, string>; replayed: boolean }
  | { kind: "error"; status: number; body: unknown; headers?: Record<string, string> };

export const receiptIdFor = (paymentHeader: string) => createHash("sha256").update(paymentHeader, "utf8").digest("hex").slice(0, 32);

export async function runPaidSetup(paymentHeader: string, d: PaidDeps): Promise<PaidOutcome> {
  const now = () => (d.now ? d.now() : new Date()).toISOString();
  const id = receiptIdFor(paymentHeader);

  // Same payment again: never settle twice. Return what we have.
  const existing = await d.receipts.get(id);
  if (existing && existing.receipt.status !== "not_charged") return { kind: "ok", status: 200, record: existing, replayed: true };

  let research: Research, sha: string;
  try {
    research = await d.research();
    sha = await d.saveSnapshot(research);
  } catch (e) {
    await d.cancel("handler_failed", e).catch(() => undefined);
    return { kind: "error", status: 503, body: { error: `Research failed, you were not charged: ${e instanceof Error ? e.message : e}` } };
  }

  const pending: ReceiptRecord = {
    receipt: {
      receipt_id: id, status: "pending", setup_id: research.setup_id, symbol: research.symbol, snapshot_sha256: sha,
      paid: null, created_at: now(), updated_at: now(),
      note: "Settlement started. If you see this status, the payment may or may not have settled; the research is yours either way.",
    },
    research,
  };
  try {
    await d.receipts.put(pending);
  } catch (e) {
    await d.cancel("settlement_preflight_failed", e).catch(() => undefined);
    return { kind: "error", status: 503, body: { error: "Could not store a receipt before charging, so you were not charged. Try again." } };
  }

  let settle: SettleResult;
  try {
    settle = await d.settle();
  } catch (e) {
    // Unknown outcome: keep the pending record (the research stays retrievable).
    return { kind: "error", status: 502, body: { error: `Settlement outcome unknown: ${e instanceof Error ? e.message : e}`, receipt_id: id } };
  }
  if (!settle.success) {
    await d.receipts.put({ ...pending, receipt: { ...pending.receipt, status: "not_charged", updated_at: now(), note: "Settlement failed; not charged." } }).catch(() => undefined);
    return { kind: "error", status: settle.status, body: settle.body, headers: settle.headers };
  }

  const paid: ReceiptRecord = {
    ...pending,
    receipt: {
      ...pending.receipt, status: "paid", updated_at: now(), note: undefined,
      paid: { network: settle.network ?? d.network, transaction: settle.transaction, payer: settle.payer ?? null, price: d.price },
    },
  };
  try {
    await d.receipts.put(paid);
  } catch {
    // The payment settled but the final write failed: the pending record still
    // holds the research. Return the paid receipt now; a retry returns the pending one.
  }
  return { kind: "ok", status: 200, record: paid, headers: settle.headers, replayed: false };
}
