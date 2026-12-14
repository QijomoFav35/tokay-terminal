"use client";
/**
 * After a buy: one OCO order on Jupiter Trigger that sells the tokens at the
 * research target or the research stop, whichever comes first. Your wallet
 * signs a sign-in message and the deposit; the levels come from the server's
 * research and are checked again there before the order is created.
 */
import { useEffect, useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { fromB64, toB64, type Fill } from "./ExecutePanel";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
interface Plan { available: boolean; reason?: string; mint?: string; decimals?: number; multiplier?: number; tpPriceUsd?: number; slPriceUsd?: number; expiresAtMs?: number }

export function BracketPanel({ fill }: { fill: Fill }) {
  const { publicKey, signMessage, signTransaction } = useWallet();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [step, setStep] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/v1/bracket/${fill.symbol}/plan`).then((r) => r.json()).then(setPlan).catch(() => setPlan({ available: false, reason: "Could not load the bracket plan." }));
  }, [fill.symbol]);

  if (!plan) return null;
  if (!plan.available) return <p className="note">Bracket: {plan.reason}</p>;

  const call = async (name: string, body: Record<string, unknown>, token?: string) => {
    const r = await fetch(`/api/v1/bracket/${fill.symbol}/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, j: j as Record<string, unknown> };
  };

  const place = async () => {
    if (!publicKey || !signMessage || !signTransaction) { setErr("This wallet cannot sign messages and transactions."); return; }
    setErr(null);
    try {
      const wallet = publicKey.toBase58();
      setStep("Sign in to Jupiter with your wallet…");
      const ch = await call("challenge", { walletPubkey: wallet });
      if (!ch.ok || typeof ch.j.challenge !== "string") throw new Error(String(ch.j.error ?? "No sign-in challenge"));
      const sig = await signMessage(new TextEncoder().encode(ch.j.challenge));
      const vr = await call("verify", { walletPubkey: wallet, signatureB64: toB64(sig) });
      const token = vr.j.accessToken;
      if (!vr.ok || typeof token !== "string") throw new Error(String(vr.j.error ?? "Sign-in failed"));
      setStep("Preparing your vault…");
      const v = await call("vault", {}, token);
      if (!v.ok) { const reg = await call("register", {}, token); if (!reg.ok && reg.status !== 409) throw new Error(String(reg.j.error ?? "Could not create a vault")); }
      const raw = fill.outputAmountRaw ?? String(Math.floor((fill.tokenOutUi / (plan.multiplier ?? 1)) * 10 ** (plan.decimals ?? 0)));
      setStep("Sign the deposit in your wallet…");
      const craft = await call("craft", { inputMint: plan.mint, outputMint: USDC, userAddress: wallet, amount: raw, orderType: "price", orderSubType: "oco" }, token);
      if (!craft.ok || typeof craft.j.transaction !== "string") throw new Error(String(craft.j.error ?? "Could not craft the deposit"));
      const signed = await signTransaction(VersionedTransaction.deserialize(fromB64(craft.j.transaction)));
      setStep("Creating the bracket…");
      const cr = await call("create", {
        orderType: "oco", depositRequestId: craft.j.requestId, depositSignedTx: toB64(signed.serialize()), userPubkey: wallet,
        inputMint: plan.mint, inputAmount: raw, outputMint: USDC, triggerMint: plan.mint,
        expiresAt: plan.expiresAtMs, tpPriceUsd: plan.tpPriceUsd, slPriceUsd: plan.slPriceUsd,
      }, token);
      if (!cr.ok || typeof cr.j.id !== "string") throw new Error(String(cr.j.error ?? "Could not create the bracket"));
      setOrderId(cr.j.id);
      setStep("");
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setStep(""); }
  };

  return (
    <div className="exec">
      <b>Bracket your {fill.symbol}</b>
      <div className="detail"><span>Take profit (research)</span><b className="pos">${plan.tpPriceUsd}</b></div>
      <div className="detail"><span>Stop (research)</span><b className="neg">${plan.slPriceUsd}</b></div>
      <div className="detail"><span>Expires</span><b>{new Date(plan.expiresAtMs ?? 0).toLocaleString()}</b></div>
      {orderId ? (
        <p className="ok">Bracket live on Jupiter (order {orderId.slice(0, 8)}…). One side fills, the other cancels. Manage it at <a className="underline" href="https://jup.ag/limit" target="_blank" rel="noreferrer">jup.ag/limit</a>.</p>
      ) : (
        <button className="primary" disabled={!!step} onClick={place}>{step || "Set stop and target in one order"}</button>
      )}
      <p className="note">A stop is not guaranteed: a fast move or a gap can fill it worse, or not at all.</p>
      {err && <p className="bad" role="alert">{err}</p>}
    </div>
  );
}
