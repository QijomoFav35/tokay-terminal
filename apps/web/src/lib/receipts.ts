/** Paid results, retrievable later with their receipt id (kept on the server's disk). */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Research } from "@tokay/research";

const dir = () => join(process.env.DATA_DIR ?? "./data", "receipts");

export async function saveReceipt(receipt: { receipt_id: string }, research: Research) {
  await mkdir(dir(), { recursive: true });
  await writeFile(join(dir(), `${receipt.receipt_id}.json`), JSON.stringify({ receipt, research }));
}

export async function loadReceipt(id: string): Promise<unknown | null> {
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  try {
    return JSON.parse(await readFile(join(dir(), `${id}.json`), "utf8"));
  } catch {
    return null;
  }
}
