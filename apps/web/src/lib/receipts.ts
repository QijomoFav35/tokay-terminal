/**
 * Paid results, retrievable later with their receipt id. Stored under
 * DATA_DIR/receipts with atomic writes; DATA_DIR must be a persistent disk in
 * production (see docs/deploy.md), or receipts are lost on restart.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite } from "@tokay/backtest";
import type { ReceiptRecord, ReceiptStore } from "./paid-flow";

const ID = /^[0-9a-f]{32}$/;

export class FileReceiptStore implements ReceiptStore {
  constructor(readonly dir: string) {}
  async get(id: string): Promise<ReceiptRecord | null> {
    if (!ID.test(id)) return null;
    try {
      return JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as ReceiptRecord;
    } catch {
      return null;
    }
  }
  async put(rec: ReceiptRecord): Promise<void> {
    if (!ID.test(rec.receipt.receipt_id)) throw new Error("bad receipt id");
    await atomicWrite(this.dir, `${rec.receipt.receipt_id}.json`, JSON.stringify(rec));
  }
}

export const receiptStore = () => new FileReceiptStore(join(process.env.DATA_DIR ?? "./data", "receipts"));

export async function loadReceipt(id: string): Promise<ReceiptRecord | null> {
  return receiptStore().get(id);
}
