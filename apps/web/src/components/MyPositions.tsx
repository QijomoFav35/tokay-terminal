"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { explorer } from "./DevnetWallet";

interface Pos { address: string; asset: string; side: "call" | "put"; strikeUsd: number; expiry: number; costUsdc: number; maxPayoutUsdc: number; status: string; payoutUsdc: number }
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The connected wallet's contracts, right under the desk: open first, then the last few settled. */
export function MyPositions({ refreshKey }: { refreshKey: number }) {
  const { publicKey } = useWallet();
  const [rows, setRows] = useState<Pos[] | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!publicKey) { setRows(null); return; }
    const load = () => fetch(`/api/options/positions?wallet=${publicKey.toBase58()}`).then((r) => r.json()).then((j) => j.positions && setRows(j.positions)).catch(() => {});
    load();
    const t = setInterval(() => { load(); setNow(Math.floor(Date.now() / 1000)); }, 30_000);
    return () => clearInterval(t);
  }, [publicKey, refreshKey]);
  if (!publicKey || !rows) return null;
  const open = rows.filter((p) => p.status === "open"), done = rows.filter((p) => p.status !== "open").slice(0, 5);
  const left = (t: number) => { const s = Math.max(0, t - now), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
  return (
    <section className="op-card" aria-label="Your positions">
      <h2>Your positions <span className="op-muted op-small">{open.length} open</span></h2>
      {rows.length === 0 ? <p className="op-muted op-pad-x">No contracts yet. Your first one will show here.</p> : (
        <div className="op-scroll">
          <table className="op-table">
            <thead><tr><th>Contract</th><th>Settles</th><th className="r">Paid</th><th className="r">Max payout</th><th>Result</th><th></th></tr></thead>
            <tbody>
              {[...open, ...done].map((p) => (
                <tr key={p.address}>
                  <td><b>{p.asset.replace(/x$/, "")} {p.strikeUsd} {p.side}</b></td>
                  <td>{p.status === "open" ? `in ${left(p.expiry)}` : new Date(p.expiry * 1000).toUTCString().slice(5, 22)}</td>
                  <td className="r tabular-nums">{usd(p.costUsdc)}</td>
                  <td className="r tabular-nums">{usd(p.maxPayoutUsdc)}</td>
                  <td>{p.status === "open" ? <span className="op-muted">open</span> : <span className={p.payoutUsdc > p.costUsdc ? "pos" : "neg"}>{p.status === "refunded" ? "refunded" : `paid ${usd(p.payoutUsdc)}`}</span>}</td>
                  <td><Link className="underline" href={`/share/${p.address}`}>share</Link> · <a className="underline" href={explorer(p.address, "address")} target="_blank" rel="noreferrer">chain</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="op-small op-pad-x"><Link className="underline" href="/portfolio">All positions</Link></p>
    </section>
  );
}
