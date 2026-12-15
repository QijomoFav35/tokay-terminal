"use client";
/**
 * Buy with your own wallet. Tokay builds the Jupiter order only when its own
 * trade check clears this exact size and loss budget, shows you what you will
 * sign, and your wallet signs it. Tokay never holds a key or funds.
 */
import { useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import type { CheckResult } from "@tokay/research/trade-check";

interface Order {
  review: { loss: number; netRR: number };
  wallet: string;
  requestId: string;
  transaction: string;
  expiresAt: number;
  summary: { symbol: string; mint: string; usdcIn: number; tokenOutUi: number; minTokenOutUi: number | null };
}
export interface Fill { symbol: string; mint: string; signature: string; tokenOutUi: number; outputAmountRaw: string | null }

export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const toB64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const qty = (v: number) => (v >= 1 ? v.toFixed(4) : v.toPrecision(4));

export function ExecutePanel({ symbol, size, budget, check, onFilled }: { symbol: string; size: number; budget: number; check: CheckResult | null; onFilled: (f: Fill) => void }) {
  const { publicKey, signTransaction, connected, disconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const [order, setOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState<"" | "order" | "sign">("");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ signature: string } | null>(null);
  const clears = check?.state === "fits_budget";

  if (!connected || !publicKey) {
    return (
      <div className="exec">
        <button className="primary" onClick={() => setVisible(true)}>Connect wallet to buy</button>
        <p className="note">Your wallet signs every trade. Tokay never holds keys or funds.</p>
      </div>
    );
  }

  const getOrder = async () => {
    setBusy("order"); setErr(null); setOrder(null); setDone(null);
    try {
      const r = await fetch(`/api/v1/desk/${symbol}/order`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ size_usd: size, loss_budget_usd: budget, taker: publicKey.toBase58() }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `Order failed (${r.status})`);
      setOrder({ ...j, wallet: publicKey.toBase58() });
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  };

  const sign = async () => {
    if (!order || !signTransaction || !clears || order.wallet !== publicKey.toBase58()) return;
    if (Date.now() / 1000 >= order.expiresAt) { setOrder(null); setErr("That order expired. Review a new one."); return; }
    setBusy("sign"); setErr(null);
    try {
      const tx = VersionedTransaction.deserialize(fromB64(order.transaction));
      const signed = await signTransaction(tx);
      if (Date.now() / 1000 >= order.expiresAt) throw new Error("Review expired while signing. Refresh the order.");
      const r = await fetch("/api/v1/desk/execute", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: order.requestId, signedTransaction: toB64(signed.serialize()) }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `Execute failed (${r.status})`);
      if (!j.ok) throw new Error(`Not filled: ${j.error ?? j.status}${j.signature ? ` (${j.signature.slice(0, 8)}…)` : ""}`);
      setDone({ signature: j.signature });
      onFilled({ symbol, mint: order.summary.mint, signature: j.signature, tokenOutUi: order.summary.tokenOutUi, outputAmountRaw: j.outputAmountResult });
      setOrder(null);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  };

  return (
    <div className="exec" aria-live="polite">
      <div className="between"><small className="mut">Wallet {publicKey.toBase58().slice(0, 4)}…{publicKey.toBase58().slice(-4)}</small><button className="linkish" onClick={() => disconnect()}>Disconnect</button></div>
      {!order && !done && (
        <button className="primary" disabled={!clears || busy !== ""} onClick={getOrder} title={clears ? undefined : "The trade check must say it fits your budget first"}>
          {busy === "order" ? "Building order…" : clears ? `Review buy of ${symbol} for $${size}` : "Buy is available when the check fits your budget"}
        </button>
      )}
      {order && (
        <div className="confirm">
          <b>You are about to sign</b>
          <div className="detail"><span>Pay</span><b>{order.summary.usdcIn.toFixed(2)} USDC</b></div>
          <div className="detail"><span>Receive</span><b>{qty(order.summary.tokenOutUi)} {symbol}</b></div>
          {order.summary.minTokenOutUi !== null && <div className="detail"><span>At least</span><b>{qty(order.summary.minTokenOutUi)} {symbol}</b></div>}
          <div className="detail"><span>Mint</span><b className="mono">{order.summary.mint.slice(0, 6)}…{order.summary.mint.slice(-4)}</b></div>
          <p className="note">At minimum output, modeled loss is ${order.review.loss.toFixed(2)} and reward/risk is {order.review.netRR.toFixed(2)}R. Gaps and costs can increase losses.</p>
          <button className="primary" disabled={!clears || busy !== "" || order.wallet !== publicKey.toBase58() || Date.now() / 1000 >= order.expiresAt} onClick={sign}>{busy === "sign" ? "Waiting for your wallet…" : "Sign in wallet"}</button>
          <button className="secondary" disabled={busy !== ""} onClick={() => setOrder(null)}>Cancel</button>
        </div>
      )}
      {done && (
        <p className="ok">Filled. <a className="underline" href={`https://solscan.io/tx/${done.signature}`} target="_blank" rel="noreferrer">View on Solscan →</a></p>
      )}
      {err && <p className="bad" role="alert">{err}</p>}
    </div>
  );
}
