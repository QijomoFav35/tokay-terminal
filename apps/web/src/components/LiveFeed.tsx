"use client";
import { useEffect, useState } from "react";
import { explorer } from "@/lib/explorer";

interface Live {
  at: number;
  totals: { contracts: number; premiumsUsdc: number; paidOutUsdc: number; open: number; lockedUsdc: number; settled: number; agents: number };
  decisions: { at: number; name: string; house: boolean; outcome: "bought" | "skipped" | "failed"; detail: string; tx?: string }[];
  contracts: { address: string; who: string; house: boolean; agent: boolean; asset: string; side: string; strike: number; expiry: number; openedAt: number; cost: number; maxPayout: number; status: string; payout: number; settlePrice: number }[];
}

const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ago = (t: number, now: number) => { const s = Math.max(0, now - t); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`; };

/** Live activity, refreshed every 15 seconds: running totals, agent decisions and contracts on chain, newest first. */
export function LiveFeed({ compact = false }: { compact?: boolean }) {
  const [d, setD] = useState<Live | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const load = () => fetch("/api/options/live").then((r) => r.json()).then((j) => { if (j.totals) { setD(j); setStale(false); } }).catch(() => setStale(true));
    load();
    const a = setInterval(load, 15_000), b = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => { clearInterval(a); clearInterval(b); };
  }, []);
  const rows = compact ? 6 : 30;
  return (
    <section className="op-card op-live" aria-live="polite">
      <div className="op-live-head">
        <h2><span className={`op-dot ${stale ? "off" : ""}`} aria-hidden /> Live on Solana devnet</h2>
        <span className="op-muted op-small">{d ? `updated ${ago(d.at, now)} ago` : "connecting…"}</span>
      </div>
      {d && (
        <div className="op-totals">
          <div><b>{d.totals.contracts.toLocaleString()}</b><span>contracts sold</span></div>
          <div><b>{usd(d.totals.premiumsUsdc)}</b><span>premiums paid</span></div>
          <div><b>{usd(d.totals.paidOutUsdc)}</b><span>paid out to buyers</span></div>
          <div><b>{d.totals.open}</b><span>open, {usd(d.totals.lockedUsdc)} locked</span></div>
          {!compact && <div><b>{d.totals.agents}</b><span>agents</span></div>}
        </div>
      )}
      <div className={`op-live-cols ${compact ? "one" : ""}`}>
        <div>
          <h3>Contracts on chain</h3>
          <ul className="op-feed">
            {d?.contracts.slice(0, rows).map((c) => (
              <li key={c.address}>
                <span className="op-feed-time">{ago(c.status === "open" ? c.openedAt : c.expiry, now)}</span>
                <span>
                  <b>{c.who}</b>{c.house && <span className="op-chip op-chip-sm">House</span>} {c.status === "open" ? "bought" : "settled"} {c.asset.replace(/x$/, "")} {c.strike} {c.side}{" "}
                  {c.status === "open" ? <span className="op-muted">for {usd(c.cost)}, pays up to {usd(c.maxPayout)}</span>
                    : <span className={c.payout > c.cost ? "pos" : "neg"}>at {c.settlePrice.toFixed(2)}: {c.payout > 0 ? `paid ${usd(c.payout)}` : "paid $0"}</span>}
                  {" "}<a href={explorer(c.address, "address")} target="_blank" rel="noreferrer">view</a>
                </span>
              </li>
            ))}
          </ul>
        </div>
        {!compact && (
          <div>
            <h3>Agent decisions</h3>
            <ul className="op-feed">
              {d?.decisions.map((x, i) => (
                <li key={`${x.at}-${i}`}>
                  <span className="op-feed-time">{ago(x.at, now)}</span>
                  <span><b>{x.name}</b> <span className={`op-out ${x.outcome}`}>{x.outcome}</span> {x.detail}{x.tx && <> <a href={explorer(x.tx)} target="_blank" rel="noreferrer">tx</a></>}</span>
                </li>
              ))}
              {d && !d.decisions.length && <li className="op-muted">Waiting for the next decision…</li>}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
