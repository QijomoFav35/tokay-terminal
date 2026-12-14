import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { messageHash, verifyOrder, verifySigned, type Expected } from "../src/lib/execution.js";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MINT = "Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu";
const user = Keypair.generate();
const other = Keypair.generate();

function tx(payer: Keypair) {
  const msg = new TransactionMessage({
    payerKey: payer.publicKey, recentBlockhash: "11111111111111111111111111111111",
    instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: other.publicKey, lamports: 1 })],
  }).compileToV0Message();
  return new VersionedTransaction(msg);
}
const b64 = (t: VersionedTransaction) => Buffer.from(t.serialize()).toString("base64");
const exp = (over: Partial<Expected> = {}): Expected => ({
  taker: user.publicKey.toBase58(), inputMint: USDC, outputMint: MINT, inAmountRaw: 500_000_000n,
  checkedQtyUi: 1, decimals: 8, multiplier: 1, ...over,
});
const order = (t = tx(user), over = {}) => ({
  requestId: "r1", inputMint: USDC, outputMint: MINT, inAmount: "500000000", outAmount: "100000000", otherAmountThreshold: "99500000", transaction: b64(t), ...over,
});

test("a correct order passes and reports the token amounts", () => {
  const v = verifyOrder(order(), exp());
  assert.equal(v.tokenOutUi, 1);
  assert.equal(v.minTokenOutUi, 0.995);
});

test("wrong mint, wrong amount, or no transaction are refused", () => {
  assert.throws(() => verifyOrder(order(undefined, { outputMint: USDC }), exp()), /not the verified mint/);
  assert.throws(() => verifyOrder(order(undefined, { inAmount: "600000000" }), exp()), /not the .* checked/);
  assert.throws(() => verifyOrder(order(undefined, { transaction: "" }), exp()), /no transaction/);
  assert.throws(() => verifyOrder({ errorCode: 1, errorMessage: "Insufficient funds" }, exp()), /Insufficient funds/);
});

test("a transaction the user's wallet does not sign is refused", () => {
  assert.throws(() => verifyOrder(order(tx(other)), exp()), /not yours to sign/);
});

test("price drift beyond 2% of the checked quantity is refused", () => {
  assert.throws(() => verifyOrder(order(), exp({ checkedQtyUi: 1.03 })), /price moved/);
  assert.doesNotThrow(() => verifyOrder(order(), exp({ checkedQtyUi: 1.01 })));
});

test("execute accepts only the issued, unchanged, signed transaction", () => {
  const t = tx(user);
  const issued = { taker: user.publicKey.toBase58(), symbol: "METAx", messageSha256: messageHash(t), expiresAt: 100, lastValidBlockHeight: null };
  assert.throws(() => verifySigned(b64(t), issued, 50), /not signed/);
  t.sign([user]);
  assert.doesNotThrow(() => verifySigned(b64(t), issued, 50));
  assert.throws(() => verifySigned(b64(t), issued, 101), /expired/);
  assert.throws(() => verifySigned(b64(t), undefined, 50), /not issued here/);
  const tampered = tx(user); tampered.sign([user]);
  const other2 = { ...issued, messageSha256: "00" };
  assert.throws(() => verifySigned(b64(tampered), other2, 50), /differs/);
});
