"use client";
import { useEffect, useState } from "react";
import { DEVNET } from "@tokay/options/devnet";
import { explorer } from "./DevnetWallet";

interface Totals { open: number; lockedUsdc: number; vaultUsdc?: number | null }
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ADDRS = [
  { label: "Options program", key: DEVNET.programId },
  { label: "Pool vault", key: DEVNET.vault },
  { label: "Price and settlement signer", key: DEVNET.priceSigner },
];

function Addr({ label, k }: { label: string; k: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="op-addr">
      <span>{label}</span>
      <code title={k}>{k.slice(0, 6)}…{k.slice(-4)}</code>
      <button onClick={() => { navigator.clipboard?.writeText(k); setDone(true); setTimeout(() => setDone(false), 1500); }} aria-label={`Copy ${label} address`}>{done ? "Copied" : "Copy"}</button>
      <a href={explorer(k, "address")} target="_blank" rel="noreferrer" aria-label={`${label} on Solana Explorer`}>Explorer</a>
    </div>
  );
}

/** Live pool solvency: USDC in the vault against the full payout locked for open contracts, plus the on-chain addresses to check it. */
export function PoolStrip() {
  const [t, setT] = useState<Totals | null>(null);
  useEffect(() => {
    const load = () => fetch("/api/options/live").then((r) => r.json()).then((j) => { if (j.totals) setT(j.totals); }).catch(() => {});
    load();
    const i = setInterval(load, 15_000);
    return () => clearInterval(i);
  }, []);
  const vault = t?.vaultUsdc ?? null;
  const coverage = vault !== null && t && t.lockedUsdc > 0 ? vault / t.lockedUsdc : null;
  return (
    <section className="op-card op-pool" aria-label="Pool solvency">
      <div className="op-pool-nums">
        <div><b>{vault === null ? "…" : usd(vault)}</b><span>USDC in the pool vault</span></div>
        <div><b>{t ? usd(t.lockedUsdc) : "…"}</b><span>most the pool could owe on {t?.open ?? "…"} open contracts</span></div>
        <div><b>{coverage === null ? (t && t.lockedUsdc === 0 ? "No open risk" : "…") : `${coverage.toFixed(1)}×`}</b><span>vault balance ÷ largest possible payout</span></div>
      </div>
      <div className="op-addrs">{ADDRS.map((a) => <Addr key={a.key} label={a.label} k={a.key} />)}</div>
    </section>
  );
}
