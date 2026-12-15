"use client";
/**
 * The xStock screener: every tokenized stock against the price of its real
 * share. Sort any column; a row opens the pre-trade check on the desk.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { TokenIcon } from "@/components/TokenIcon";

export interface ScreenRow {
  symbol: string;
  name: string;
  logo: string | null;
  price: number | null;
  change24h: number | null;
  volume24h: number | null;
  marketCap: number | null;
  fair: number | null;
  premium: number | null;
  setup: "ready" | "wait" | "skip" | "unavailable";
  side: "long" | "short" | null;
}

type Key = "symbol" | "price" | "change24h" | "volume24h" | "marketCap" | "premium" | "setup";
const SETUP_ORDER = { ready: 0, wait: 1, skip: 2, unavailable: 3 };
const money = (v: number | null) => (v === null ? "—" : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const price = (v: number | null) => (v === null ? "—" : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pct = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);

export function premiumLabel(p: number | null) {
  if (p === null) return { cls: "none", text: "No perp" };
  if (p > 0.5) return { cls: "over", text: `${pct(p)} overpriced` };
  if (p < -0.5) return { cls: "under", text: `${pct(p)} discount` };
  return { cls: "fair", text: `${pct(p)} fair` };
}
const setupText = (r: ScreenRow) =>
  r.setup === "ready" ? `Ready · ${r.side}` : r.setup === "wait" ? `Waiting · ${r.side}` : r.setup === "skip" ? "No trade" : "No data";

export function Screener({ rows }: { rows: ScreenRow[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "volume24h", dir: -1 });
  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    const list = rows.filter((r) => !f || r.symbol.toLowerCase().includes(f) || r.name.toLowerCase().includes(f));
    const val = (r: ScreenRow): number | string => (sort.key === "symbol" ? r.symbol : sort.key === "setup" ? SETUP_ORDER[r.setup] : r[sort.key] ?? -Infinity);
    return [...list].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [rows, q, sort]);
  const head = (key: Key, label: string, num = true) => (
    <th className={num ? "num" : ""} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "symbol" || key === "setup" ? 1 : -1 }))}>
        {label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );

  return (
    <div className="sc">
      <div className="sc-tools">
        <input className="sc-search" placeholder="Search NVDAx, Tesla…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tokenized stocks" />
        <div className="sc-sorts" role="group" aria-label="Quick sort">
          <button className={sort.key === "premium" && sort.dir === -1 ? "on" : ""} onClick={() => setSort({ key: "premium", dir: -1 })}>Most overpriced</button>
          <button className={sort.key === "premium" && sort.dir === 1 ? "on" : ""} onClick={() => setSort({ key: "premium", dir: 1 })}>Biggest discount</button>
          <button className={sort.key === "change24h" && sort.dir === -1 ? "on" : ""} onClick={() => setSort({ key: "change24h", dir: -1 })}>Top gainers</button>
          <button className={sort.key === "volume24h" && sort.dir === -1 ? "on" : ""} onClick={() => setSort({ key: "volume24h", dir: -1 })}>Most traded</button>
        </div>
      </div>
      <table className="sc-table">
        <thead>
          <tr>
            {head("symbol", "Token", false)}
            {head("price", "Price")}
            {head("change24h", "24h")}
            {head("volume24h", "Volume 24h")}
            {head("marketCap", "Market cap")}
            <th className="num"><span className="th">Fair value</span></th>
            {head("premium", "vs real share")}
            {head("setup", "Setup", false)}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const p = premiumLabel(r.premium);
            return (
              <tr key={r.symbol} onClick={() => router.push(`/desk?symbol=${r.symbol}`)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") router.push(`/desk?symbol=${r.symbol}`); }} aria-label={`Check ${r.symbol} on the desk`}>
                <td className="tok"><TokenIcon symbol={r.symbol} src={r.logo} size={30} /><span><b>{r.symbol}</b><small>{r.name}</small></span></td>
                <td className="num strong">{price(r.price)}</td>
                <td className={`num ${r.change24h !== null && r.change24h < 0 ? "neg" : "pos"}`}>{pct(r.change24h)}</td>
                <td className="num">{money(r.volume24h)}</td>
                <td className="num">{money(r.marketCap)}</td>
                <td className="num mut">{price(r.fair)}</td>
                <td className="num"><span className={`chip ${p.cls}`}>{p.text}</span></td>
                <td className={`setup ${r.setup}`}>{setupText(r)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!shown.length && <p className="sc-empty">No tokenized stock matches “{q}”.</p>}
    </div>
  );
}
