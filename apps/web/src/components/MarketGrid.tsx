import Link from "next/link";
import { TokenIcon } from "./TokenIcon";
import { CLASS_COLOR, CLASS_LABEL, STATUS_TEXT, type CardRow, type CgCoin } from "@/lib/categories";
import type React from "react";

const px = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
const pct = (v: number | null) => (v === null ? "" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
const usd = (v: number | null) => (v === null ? "—" : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v).toLocaleString("en-US")}`);

/** Tradeable markets: one card each, the whole card opens it on the desk. */
export function MarketGrid({ rows }: { rows: CardRow[] }) {
  return (
    <div className="mk-grid">
      {rows.map((r) => (
        <Link key={r.symbol} href={`/desk?symbol=${r.symbol}`} className="mk-card" style={{ "--c": CLASS_COLOR[r.category] } as React.CSSProperties}>
          <div className="mk-top">
            <TokenIcon symbol={r.symbol} src={r.logo} size={36} />
            <span className="mk-id"><b>{r.symbol}</b><small>{r.name}</small></span>
            <span className="mk-class">{CLASS_LABEL[r.category]}</span>
          </div>
          <div className="mk-price">
            <b>{r.price !== null ? `$${px(r.price)}` : "—"}</b>
            <span className={r.change !== null && r.change < 0 ? "neg" : "pos"}>{pct(r.change)}</span>
          </div>
          <div className={`mk-status ${r.status}`}>
            <i aria-hidden />
            {STATUS_TEXT[r.status]}{r.side && r.status !== "skip" && r.status !== "unavailable" ? ` · ${r.side}` : ""}
          </div>
        </Link>
      ))}
    </div>
  );
}

/** Read-only CoinGecko coins (no research, no trading here), with a peg column for stablecoins. */
export function CoinTable({ coins, peg = false, color }: { coins: CgCoin[]; peg?: boolean; color: string }) {
  return (
    <div className="mk-table" style={{ "--c": color } as React.CSSProperties}>
      {coins.map((c) => {
        const off = peg && c.price !== null ? (c.price - 1) * 100 : null;
        return (
          <div key={c.id} className="mk-row">
            <TokenIcon symbol={c.symbol} src={c.image} size={30} />
            <span className="mk-id"><b>{c.symbol}</b><small>{c.name}</small></span>
            <span className="mk-num"><b>{c.price !== null ? `$${peg ? c.price.toFixed(4) : px(c.price)}` : "—"}</b><small className={peg ? (off !== null && Math.abs(off) > 0.5 ? "neg" : "") : c.change24h !== null && c.change24h < 0 ? "neg" : "pos"}>{peg ? (off === null ? "" : `${off >= 0 ? "+" : ""}${off.toFixed(2)}% from $1`) : pct(c.change24h)}</small></span>
            <span className="mk-num mk-cap"><b>{usd(c.marketCap)}</b><small>market cap</small></span>
          </div>
        );
      })}
    </div>
  );
}

export function CategoryHead({ title, color, children }: { title: string; color: string; children: React.ReactNode }) {
  return (
    <header className="mk-head" style={{ "--c": color } as React.CSSProperties}>
      <h1>{title}</h1>
      <div className="mk-lede">{children}</div>
    </header>
  );
}
