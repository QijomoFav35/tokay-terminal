"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { TokenIcon } from "@/components/TokenIcon";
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
        <p>What is happening to each stock&apos;s token on Solana right now: whale trades, buying against selling, and where the token trades against the real share. Read from CoinGecko&apos;s on-chain data, refreshed every 10 minutes. A card leans call or put only when the flow is clearly one-sided; that is a description of the flow, not a forecast.</p>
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
                    <div><dt>Whale trades, 24 h</dt><dd>{w.buys + w.sells ? <><span className="pos">{usd0(w.buyUsd)} in</span> · <span className="neg">{usd0(w.sellUsd)} out</span></> : "none"}</dd></div>
                    <div><dt>Buys against sells, 24 h</dt><dd>{tx ? `${Math.round((c.flow.buys24h / tx) * 100)}% buys of ${tx.toLocaleString()}` : "no trades"}</dd></div>
                    <div><dt>Token against share</dt><dd>{c.premiumPct === null ? "–" : `${c.premiumPct >= 0 ? "+" : "−"}${Math.abs(c.premiumPct).toFixed(2)}%`}</dd></div>
                    <div><dt>Pool liquidity</dt><dd>{usd0(c.pool.liquidityUsd)}</dd></div>
                  </dl>
                ) : null}
                <p className="in-meaning">{c.meaning}</p>
                {w.largest && <p className="op-small op-muted">Largest: {usd0(w.largest.usd)} {w.largest.kind}, {ago(w.largest.at)} · <a className="underline" href={`https://solscan.io/tx/${w.largest.tx}`} target="_blank" rel="noreferrer">Solscan</a></p>}
                <p className="op-small op-muted">{c.leanWhy}</p>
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
      {d && <p className="op-fine">Whale trade: {usd0(d.whaleUsd)} or more in the stock&apos;s largest Solana pool. The percentage is the pricing model&apos;s chance that the at-the-price 1-day contract pays anything at expiry, without the markup; it is not a forecast, and on-chain flow has not been tested as a trading signal. Notes are written by an AI model from the numbers on each card only. Not investment advice.</p>}
    </div>
  );
}
