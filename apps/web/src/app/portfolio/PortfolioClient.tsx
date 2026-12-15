"use client";
import { LoadingFacts } from "@/components/LoadingFacts";
import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { explorer } from "@/components/DevnetWallet";
import { TokenIcon } from "@/components/TokenIcon";

interface Pos {
  address: string; buyer: string; asset: string; side: "call" | "put"; strikeUsd: number; widthUsd: number; expiry: number;
  costUsdc: number; maxPayoutUsdc: number; openedAt: number; status: "open" | "settled" | "refunded"; settlePriceUsd: number; payoutUsdc: number;
}

const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (t: number) => new Date(t * 1000).toUTCString().slice(5, 22) + " UTC";

function Table({ rows, showBuyer }: { rows: Pos[]; showBuyer?: boolean }) {
  if (!rows.length) return <p className="op-muted op-pad">No positions yet.</p>;
  return (
    <div className="op-table-wrap">
      <table className="op-table">
        <thead><tr><th>Contract</th><th>Settles</th><th className="r">Paid</th><th className="r">Max payout</th><th>Result</th>{showBuyer && <th>Buyer</th>}<th></th></tr></thead>
        <tbody>
          {rows.map((p) => {
            const pnl = p.payoutUsdc - p.costUsdc;
            return (
              <tr key={p.address}>
                <td><span className="op-contract"><TokenIcon symbol={p.asset} src={`/logos/${p.asset}.png`} size={22} /> {p.asset.replace(/x$/, "")} {p.side} {p.strikeUsd}<small className="op-muted"> cap {p.widthUsd}</small></span></td>
                <td>{when(p.expiry)}</td>
                <td className="r tabular-nums">{usd(p.costUsdc)}</td>
                <td className="r tabular-nums">{usd(p.maxPayoutUsdc)}</td>
                <td>
                  {p.status === "open" && <span className="op-chip">Open</span>}
                  {p.status === "settled" && <span className={`op-chip ${pnl >= 0 ? "pos" : "neg"}`}>Settled at {p.settlePriceUsd.toFixed(2)}: paid {usd(p.payoutUsdc)} ({pnl >= 0 ? "+" : "−"}{usd(Math.abs(pnl))})</span>}
                  {p.status === "refunded" && <span className="op-chip">Refunded {usd(p.payoutUsdc)}</span>}
                </td>
                {showBuyer && <td className="op-muted">{p.buyer.slice(0, 4)}…{p.buyer.slice(-4)}</td>}
                <td><a href={`/share/${p.address}`}>Share</a> · <a href={explorer(p.address, "address")} target="_blank" rel="noreferrer">On chain</a></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PortfolioClient() {
  const { publicKey, connected } = useWallet();
  const { setVisible } = useWalletModal();
  const [mine, setMine] = useState<Pos[] | null>(null);
  const [all, setAll] = useState<{ positions: Pos[]; total: number } | null>(null);

  useEffect(() => {
    const load = () => {
      fetch("/api/options/positions").then((r) => r.json()).then(setAll).catch(() => {});
      if (publicKey) fetch(`/api/options/positions?wallet=${publicKey.toBase58()}`).then((r) => r.json()).then((j) => setMine(j.positions ?? [])).catch(() => {});
    };
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [publicKey]);

  const settled = all?.positions.filter((p) => p.status === "settled") ?? [];
  const paidIn = settled.reduce((s, p) => s + p.costUsdc, 0), paidOut = settled.reduce((s, p) => s + p.payoutUsdc, 0);

  return (
    <div className="op-wrap">
      <section className="op-hero">
        <h1>Positions</h1>
        <p>Read straight from Solana devnet. Expired contracts settle automatically within about five minutes, on the 30-minute average of the stock's Hyperliquid perp before expiry. Anyone can settle one; if nobody does within a day, the buyer gets the premium back.</p>
      </section>
      <section className="op-card">
        <h2>Your positions</h2>
        {!connected ? <p className="op-pad op-muted"><button className="op-link" onClick={() => setVisible(true)}>Connect your wallet</button> to see your contracts here.</p> : mine === null ? <div className="op-pad"><LoadingFacts label="Reading your contracts from chain" /></div> : <Table rows={mine} />}
      </section>
      <section className="op-card">
        <h2>Everyone&apos;s latest</h2>
        {all && <p className="op-muted op-small op-pad-x">{all.total} positions opened. Of the {settled.length} settled shown here, buyers paid {usd(paidIn)} and were paid {usd(paidOut)}.</p>}
        {all ? <Table rows={all.positions} showBuyer /> : <div className="op-pad"><LoadingFacts label="Reading the latest contracts from chain" /></div>}
      </section>
    </div>
  );
}
