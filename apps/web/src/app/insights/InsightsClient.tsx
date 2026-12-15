"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { TokenIcon } from "@/components/TokenIcon";
import { ArrowDownUp, Droplets, Fish, Scale } from "lucide-react";
import { LoadingFacts, SkeletonCards } from "@/components/LoadingFacts";

interface Card {
  symbol: string; underlying: string; name: string;
  pool: { name: string; address: string; liquidityUsd: number; volume24hUsd: number; volume1hUsd: number } | null;
  flow: { buys24h: number; sells24h: number; buys1h: number; sells1h: number };
  whales: { buys: number; sells: number; buyUsd: number; sellUsd: number; largest: { usd: number; kind: "buy" | "sell"; tx: string; at: string } | null };
  premiumPct: number | null; lean: "call" | "put" | null; leanWhy: string;
  contract: { side: "call" | "put"; strike: number; chance: number; cost: number } | null;
  meaning: string; writtenBy: "model" | "rule";
}
const usd0 = (v: number) => `$${v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : Math.round(v)}`;
const ago = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

export function InsightsClient() {
  const [d, setD] = useState<{ at: number; whaleUsd: number; cards: Card[] } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    const load = () => fetch("/api/options/insights").then((r) => r.json()).then((j) => { if (j.cards) { setD(j); setErr(false); } else setErr(true); }).catch(() => setErr(true));
    load();
    const t = setInterval(load, 120_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="op-wrap">
      <section className="op-hero">
        <h1>On-chain insights</h1>
        <p>Whale trades and buy/sell flow for each stock&apos;s token on Solana, from CoinGecko on-chain data. Updated every 10 minutes. Not a forecast.</p>
      </section>
      {!d && !err && <LoadingFacts label="Pulling whale trades and pool flow for 11 stocks"><SkeletonCards /></LoadingFacts>}
      {err && !d && <div className="op-alert">On-chain data is unavailable right now. Try again in a minute.</div>}
      {d && (
        <div className="in-grid">
          {d.cards.map((c) => {
            const tone = c.lean === "call" ? "up" : c.lean === "put" ? "down" : "flat";
            const w = c.whales, tx = c.flow.buys24h + c.flow.sells24h;
            return (
              <article key={c.symbol} className={`in-card in-${tone}`}>
                <header>
                  <TokenIcon symbol={c.symbol} src={`/logos/${c.symbol}.png`} size={30} />
                  <div><b>{c.underlying}</b><small>{c.name} · {c.symbol}</small></div>
                  <span className={`in-lean in-lean-${tone}`}>{c.lean === "call" ? "Flow: buying" : c.lean === "put" ? "Flow: selling" : "Flow: even"}</span>
                </header>
                {c.pool ? (
                  <dl className="in-stats">
                    <div><dt><Fish aria-hidden />Whales, 24 h</dt><dd>{w.buys + w.sells ? <><span className="pos">{usd0(w.buyUsd)} in</span> · <span className="neg">{usd0(w.sellUsd)} out</span></> : "none"}</dd></div>
                    <div><dt><ArrowDownUp aria-hidden />Buys vs sells</dt><dd>{tx ? `${Math.round((c.flow.buys24h / tx) * 100)}% buys of ${tx.toLocaleString()}` : "no trades"}</dd></div>
                    <div><dt><Scale aria-hidden />Token vs share</dt><dd>{c.premiumPct === null ? "–" : `${c.premiumPct >= 0 ? "+" : "−"}${Math.abs(c.premiumPct).toFixed(2)}%`}</dd></div>
                    <div><dt><Droplets aria-hidden />Liquidity</dt><dd>{usd0(c.pool.liquidityUsd)}</dd></div>
                  </dl>
                ) : null}
                <p className="in-meaning">{c.meaning}</p>
                {w.largest && <p className="op-small op-muted">Largest: {usd0(w.largest.usd)} {w.largest.kind}, {ago(w.largest.at)} · <a className="underline" href={`https://solscan.io/tx/${w.largest.tx}`} target="_blank" rel="noreferrer">Solscan</a></p>}
                                <footer>
                  {c.contract ? (
                    <Link className={`in-go in-go-${c.contract.side}`} href={`/trade?symbol=${c.symbol}&side=${c.contract.side}&strike=${c.contract.strike}&expiry=1d`}>
                      {c.contract.side === "call" ? "Call ↑" : "Put ↓"} {c.contract.strike}, 1 day · {Math.round(c.contract.chance * 100)}% chance of any payout
                    </Link>
                  ) : (
                    <span className="in-both">
                      <Link className="in-go in-go-call" href={`/trade?symbol=${c.symbol}&side=call&expiry=1d`}>Call ↑</Link>
                      <Link className="in-go in-go-put" href={`/trade?symbol=${c.symbol}&side=put&expiry=1d`}>Put ↓</Link>
                    </span>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}
      {d && <p className="op-fine">Whale = a trade of {usd0(d.whaleUsd)}+ in the largest Solana pool. % = model chance the 1-day contract pays anything. Notes written by an AI model from each card&apos;s numbers. Not investment advice.</p>}
    </div>
  );
}
