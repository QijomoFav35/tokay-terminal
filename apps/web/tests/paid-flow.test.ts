import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Research } from "@tokay/research";
import { runPaidSetup, receiptIdFor, type PaidDeps, type ReceiptStore } from "../src/lib/paid-flow";
import { FileReceiptStore } from "../src/lib/receipts";

const research = { setup_id: "abc", symbol: "ETH" } as unknown as Research;
const HEADER = "base64-payment-signature-from-the-buyer";

function deps(store: ReceiptStore, over: Partial<PaidDeps> = {}) {
  const calls = { settle: 0, cancel: [] as string[] };
  const d: PaidDeps = {
    research: async () => research,
    saveSnapshot: async () => "f".repeat(64),
    receipts: store,
    network: "solana:devnet",
    price: "$0.01",
    settle: async () => {
      calls.settle++;
      return { success: true, transaction: "TX1", payer: "PAYER" };
    },
    cancel: async (r) => void calls.cancel.push(r),
    ...over,
  };
  return { d, calls };
}

const disk = async () => mkdtemp(join(tmpdir(), "receipts-"));

test("happy path: paid receipt with transaction, recoverable from the payment header", async () => {
  const dir = await disk();
  const { d, calls } = deps(new FileReceiptStore(dir));
  const out = await runPaidSetup(HEADER, d);
  assert.equal(out.kind, "ok");
  assert.equal(calls.settle, 1);
  const again = await new FileReceiptStore(dir).get(receiptIdFor(HEADER)); // after a restart
  assert.equal(again?.receipt.status, "paid");
  assert.equal(again?.receipt.paid?.transaction, "TX1");
  await rm(dir, { recursive: true });
});

test("crash after settlement, before the final write: research survives as pending; retry never settles twice", async () => {
  const dir = await disk();
  const real = new FileReceiptStore(dir);
  let writes = 0;
  const crashing: ReceiptStore = { get: (id) => real.get(id), put: async (r) => { if (++writes === 2) throw new Error("process killed"); await real.put(r); } };
  const first = deps(crashing);
  await runPaidSetup(HEADER, first.d);
  assert.equal(first.calls.settle, 1);

  // Restart: new store instance on the same disk, buyer retries with the same payment.
  const retry = deps(new FileReceiptStore(dir));
  const out = await runPaidSetup(HEADER, retry.d);
  assert.equal(retry.calls.settle, 0, "must not settle the same payment twice");
  assert.equal(out.kind, "ok");
  if (out.kind === "ok") {
    assert.equal(out.replayed, true);
    assert.equal(out.record.receipt.status, "pending");
    assert.equal(out.record.research.symbol, "ETH");
  }
  await rm(dir, { recursive: true });
});

test("settlement throws (timeout, outcome unknown): pending receipt holds the research", async () => {
  const dir = await disk();
  const { d } = deps(new FileReceiptStore(dir), { settle: async () => { throw new Error("facilitator timeout"); } });
  const out = await runPaidSetup(HEADER, d);
  assert.equal(out.kind, "error");
  const rec = await new FileReceiptStore(dir).get(receiptIdFor(HEADER));
  assert.equal(rec?.receipt.status, "pending");
  assert.ok(rec?.research);
  await rm(dir, { recursive: true });
});

test("cannot store the pending receipt: payment is cancelled, never settled", async () => {
  const broken: ReceiptStore = { get: async () => null, put: async () => { throw new Error("disk full"); } };
  const { d, calls } = deps(broken);
  const out = await runPaidSetup(HEADER, d);
  assert.equal(out.kind, "error");
  if (out.kind === "error") assert.equal(out.status, 503);
  assert.equal(calls.settle, 0);
  assert.deepEqual(calls.cancel, ["settlement_preflight_failed"]);
});

test("research or snapshot fails: cancelled with handler_failed, not charged", async () => {
  const { d, calls } = deps(new FileReceiptStore(await disk()), { saveSnapshot: async () => { throw new Error("not durable"); } });
  const out = await runPaidSetup(HEADER, d);
  assert.equal(out.kind, "error");
  assert.equal(calls.settle, 0);
  assert.deepEqual(calls.cancel, ["handler_failed"]);
});

test("settlement rejected: receipt marked not_charged, and a later retry may try again", async () => {
  const dir = await disk();
  const { d } = deps(new FileReceiptStore(dir), { settle: async () => ({ success: false, status: 402, body: { error: "insufficient funds" } }) });
  const out = await runPaidSetup(HEADER, d);
  assert.equal(out.kind, "error");
  assert.equal((await new FileReceiptStore(dir).get(receiptIdFor(HEADER)))?.receipt.status, "not_charged");
  const retry = deps(new FileReceiptStore(dir));
  await runPaidSetup(HEADER, retry.d);
  assert.equal(retry.calls.settle, 1);
  await rm(dir, { recursive: true });
});
