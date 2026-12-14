/**
 * User-signed execution. Tokay builds and checks a transaction; the user's own
 * wallet signs it; Jupiter lands it. Tokay never holds a key or funds.
 *
 * Guards, in order:
 *  1. The server's own trade check for this exact size and loss budget must
 *     say "fits budget". The browser cannot unlock a buy the check refuses.
 *  2. The Jupiter order is verified before it is handed out: USDC in equals the
 *     size, the output is the verified mint, the user's wallet is a required
 *     signer, and the amount out has not drifted from the checked quote.
 *  3. /execute accepts only orders this server issued, for the same wallet,
 *     with the message bytes unchanged. It is not an open relay.
 */
import { createHash } from "node:crypto";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";

export interface JupTakerOrder {
  requestId?: string;
  inputMint?: string;
  outputMint?: string;
  inAmount?: string;
  outAmount?: string;
  otherAmountThreshold?: string;
  transaction?: string | null;
  lastValidBlockHeight?: string;
  signatureFeePayer?: string | null;
  errorCode?: number;
  errorMessage?: string;
  error?: string;
}

export interface Expected {
  taker: string;
  inputMint: string;
  outputMint: string;
  inAmountRaw: bigint;
  /** Token quantity (UI units) the trade check was computed with. */
  checkedQtyUi: number;
  decimals: number;
  multiplier: number;
  maxDriftPct?: number;
}

export interface VerifiedOrder {
  requestId: string;
  transaction: string;
  messageSha256: string;
  tokenOutUi: number;
  minTokenOutUi: number | null;
  lastValidBlockHeight: string | null;
}

export const isPubkey = (s: string) => {
  try { return new PublicKey(s).toBase58() === s; } catch { return false; }
};

export const messageHash = (tx: VersionedTransaction) => createHash("sha256").update(tx.message.serialize()).digest("hex");

/** Throws with a plain reason when the order is not exactly what was checked. Pure. */
export function verifyOrder(o: JupTakerOrder, e: Expected): VerifiedOrder {
  if (o.errorMessage || o.error || o.errorCode) throw new Error(`Jupiter could not build the order: ${o.errorMessage ?? o.error ?? `code ${o.errorCode}`}`);
  if (!o.transaction) throw new Error("Jupiter returned no transaction for this wallet (it may not hold enough USDC or SOL).");
  if (!o.requestId) throw new Error("Jupiter returned no request id.");
  if (o.inputMint !== e.inputMint) throw new Error(`The order spends ${o.inputMint}, not USDC.`);
  if (o.outputMint !== e.outputMint) throw new Error(`The order buys ${o.outputMint}, not the verified mint ${e.outputMint}.`);
  if (o.inAmount === undefined || BigInt(o.inAmount) !== e.inAmountRaw) throw new Error(`The order spends ${o.inAmount} raw USDC, not the ${e.inAmountRaw} checked.`);
  const tx = VersionedTransaction.deserialize(Buffer.from(o.transaction, "base64"));
  const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
  if (!signers.includes(e.taker)) throw new Error("The transaction does not need your wallet's signature, so it is not yours to sign.");
  const toUi = (raw: string) => (Number(BigInt(raw)) / 10 ** e.decimals) * e.multiplier;
  const out = o.outAmount ? toUi(o.outAmount) : 0;
  const drift = e.maxDriftPct ?? 2;
  if (!(out > 0)) throw new Error("The order buys nothing.");
  if (out < e.checkedQtyUi * (1 - drift / 100)) throw new Error(`The price moved: the order buys ${out} tokens, more than ${drift}% fewer than the ${e.checkedQtyUi} checked. Requote.`);
  return {
    requestId: o.requestId, transaction: o.transaction, messageSha256: messageHash(tx), tokenOutUi: out,
    minTokenOutUi: o.otherAmountThreshold ? toUi(o.otherAmountThreshold) : null, lastValidBlockHeight: o.lastValidBlockHeight ?? null,
  };
}

export interface Issued { taker: string; symbol: string; messageSha256: string; expiresAt: number; lastValidBlockHeight: string | null }

/** Checks a signed transaction against the order this server issued. Pure. */
export function verifySigned(signedB64: string, issued: Issued | undefined, now: number): VersionedTransaction {
  if (!issued) throw new Error("This order was not issued here, or it expired. Get a new one.");
  if (now > issued.expiresAt) throw new Error("This order expired. Get a new one.");
  let tx: VersionedTransaction;
  try { tx = VersionedTransaction.deserialize(Buffer.from(signedB64, "base64")); } catch { throw new Error("The signed transaction could not be read."); }
  if (messageHash(tx) !== issued.messageSha256) throw new Error("The signed transaction differs from the order issued. Nothing was sent.");
  const keys = tx.message.staticAccountKeys;
  const idx = keys.findIndex((k) => k.toBase58() === issued.taker);
  if (idx < 0 || idx >= tx.message.header.numRequiredSignatures) throw new Error("Your wallet is not a signer of this transaction.");
  if (!tx.signatures[idx] || tx.signatures[idx].every((b) => b === 0)) throw new Error("Your wallet has not signed this transaction.");
  return tx;
}
