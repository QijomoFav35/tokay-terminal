"use client";
/**
 * Short on Hyperliquid with your own wallet. The server plans the exact orders
 * from the research (entry inside the band, size from your loss budget,
 * reduce-only take-profit and stop); you approve a trading key once with your
 * wallet, and that key signs these orders in this browser. Tokay never holds
 * your funds; the key can only trade, never withdraw, and expires in 7 days.
 */
import { useState } from "react";
import { createWalletClient, custom, type EIP1193Provider } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { HttpTransport } from "@nktkas/hyperliquid";
import { approveAgent, order, updateLeverage } from "@nktkas/hyperliquid/api/exchange";
import type { PerpPlanResponse } from "@/lib/perps";

const KEY_DAYS = 7;
const eth = () => (typeof window !== "undefined" ? (window as unknown as { ethereum?: EIP1193Provider }).ethereum : undefined);
const usd = (v: number) => `$${v.toFixed(2)}`;

async function agentFor(user: string, wallet: ReturnType<typeof createWalletClient>, transport: HttpTransport) {
  const k = `tokay.hlAgent.${user.toLowerCase()}`;
  let saved: { pk: `0x${string}`; until: number } | null = null;
  try { saved = JSON.parse(localStorage.getItem(k) ?? "null"); } catch { saved = null; }
  if (saved && saved.until > Date.now() + 3_600_000) {
    const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "extraAgents", user }) });
    const list = (await r.json().catch(() => [])) as { address: string }[];
    const acct = privateKeyToAccount(saved.pk);
    if (list.some((a) => a.address.toLowerCase() === acct.address.toLowerCase())) return acct;
  }
  const pk = generatePrivateKey();
  const acct = privateKeyToAccount(pk);
  const until = Date.now() + KEY_DAYS * 86_400_000;
  await approveAgent({ transport, wallet: wallet as never }, { agentAddress: acct.address, agentName: `Tokay valid_until ${until}` });
  try { localStorage.setItem(k, JSON.stringify({ pk, until })); } catch { /* private mode: key lives for this page only */ }
  return acct;
}

export function PerpPanel({ symbol, size, budget }: { symbol: string; size: number; budget: number }) {
  const [user, setUser] = useState<`0x${string}` | null>(null);
  const [plan, setPlan] = useState<PerpPlanResponse | null>(null);
  const [step, setStep] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const fetchPlan = async (u: string) => {
    const r = await fetch(`/api/v1/perps/${symbol}/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: u, size_usd: size, loss_budget_usd: budget }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? `Plan failed (${r.status})`);
    return j as PerpPlanResponse;
  };

  const connect = async () => {
    setErr(null);
    const p = eth();
    if (!p) { setErr("No EVM wallet found. Hyperliquid needs one (Phantom, MetaMask or Rabby)."); return; }
    try {
      const [a] = (await p.request({ method: "eth_requestAccounts" })) as `0x${string}`[];
      setUser(a);
      setPlan(await fetchPlan(a));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const place = async () => {
    const p = eth();
    if (!p || !user) return;
    setErr(null); setResult(null);
    try {
      setStep("Rechecking the plan…");
      const fresh = await fetchPlan(user);
      setPlan(fresh);
      if (!fresh.available || !fresh.plan?.ok || fresh.assetId === undefined) throw new Error(fresh.reason ?? fresh.plan?.reasons.join(" ") ?? "No plan");
      const transport = new HttpTransport();
      const wallet = createWalletClient({ account: user, transport: custom(p) });
      setStep("Approve the trading key in your wallet (once per 7 days)…");
      const agent = await agentFor(user, wallet, transport);
      setStep("Setting isolated leverage…");
      await updateLeverage({ transport, wallet: agent }, { asset: fresh.assetId, isCross: false, leverage: fresh.plan.leverage });
      setStep("Placing the short with its stop and target…");
      const res = await order({ transport, wallet: agent }, { orders: fresh.plan.orders, grouping: "normalTpsl" });
      const st = (res.response.data.statuses as unknown[]).map((s) => {
        const x = s as { filled?: { totalSz: string; avgPx: string }; resting?: unknown; error?: string };
        return typeof s === "string" ? s : x.filled ? `filled ${x.filled.totalSz} @ ${x.filled.avgPx}` : x.resting ? "resting" : x.error ? `error: ${x.error}` : JSON.stringify(s);
      });
      setResult(st.join(" · "));
      setStep("");
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setStep(""); }
  };

  const pl = plan?.plan;
  return (
    <div className="exec" aria-live="polite">
      <b>Short on Hyperliquid</b>
      {!user ? (
        <button className="primary" onClick={connect}>Connect EVM wallet to short</button>
      ) : plan && !plan.available ? (
        <p className="note">{plan.reason}</p>
      ) : pl ? (
        <>
          <div className="detail"><span>Market</span><b>{plan.coin}</b></div>
          <div className="detail"><span>Sell</span><b>{pl.qty} @ ~{plan.markPx}</b></div>
          <div className="detail"><span>Notional · leverage</span><b>{usd(pl.notionalUsd)} · {pl.leverage}× isolated</b></div>
          <div className="detail"><span>Margin used</span><b>{usd(pl.marginUsd)}</b></div>
          <div className="detail"><span>Stop (research)</span><b className="neg">{plan.setup?.stop_loss} · −{usd(pl.lossAtStopUsd)}</b></div>
          <div className="detail"><span>Target (research)</span><b className="pos">{plan.setup?.target} · +{usd(pl.gainAtTargetUsd)}</b></div>
          <div className="detail"><span>Net reward / risk</span><b>{pl.netRR.toFixed(2)}×</b></div>
          {pl.ok ? (
            <button className="primary" disabled={!!step} onClick={place}>{step || "Open short with stop and target"}</button>
          ) : (
            <p className="bad">{pl.reasons.join(" ")}</p>
          )}
          <p className="note">Your wallet approves a trading key that can trade but never withdraw, valid {KEY_DAYS} days, kept only in this browser. Funding is paid while the short is open. A stop is not guaranteed in a fast move.</p>
        </>
      ) : null}
      {result && <p className="ok">Hyperliquid: {result}. <a className="underline" href={`https://app.hyperliquid.xyz/trade/${plan?.coin ?? ""}`} target="_blank" rel="noreferrer">Open on Hyperliquid →</a></p>}
      {err && <p className="bad" role="alert">{err}</p>}
    </div>
  );
}
