import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MARKETS, eligibilityAt } from "@tokay/research";
import { getAllResearch } from "@/lib/research";
import { loadArena } from "@/lib/arena";
import { marketLogos } from "@/lib/logos";
import { TokenIcon } from "@/components/TokenIcon";
import { SizeWidget, type WidgetRow } from "./SizeWidget";
import "./landing.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Tokay Terminal · size tokenized stock trades to your loss budget",
  description: "CoinGecko-powered research for 14 tokenized stocks and 3 crypto markets on Solana. Size a trade to your loss budget, check it, and sign it with your own wallet.",
};

const STOCKS = MARKETS.filter((m) => m.kind === "stock").length;
const CRYPTO = MARKETS.length - STOCKS;

const pct = (v: number | null) => (v === null ? "" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
const px = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v.toFixed(2));

export default async function Landing({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  // Old links pointed the desk at "/": send them to /desk with their parameters.
  const sp = await searchParams;
  if (sp.symbol || sp.size || sp.budget) redirect(`/desk?${new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString()}`);

  const [research, arena, logos] = await Promise.all([getAllResearch().catch(() => []), loadArena().catch(() => null), marketLogos()]);
  const now = Math.floor(Date.now() / 1000);
  const rows: WidgetRow[] = MARKETS.map((m) => {
    const r = research.find((x) => x.symbol === m.symbol);
    const s = r?.setup;
    return {
      symbol: m.symbol, name: m.name, logo: logos[m.symbol] ?? null,
      price: r?.reference_price ?? null, change: r?.analysis.change24hPct ?? null,
      state: r ? eligibilityAt(r, now).state : "unavailable",
      direction: r ? (r.decision.includes("long") ? "long" : r.decision.includes("short") ? "short" : "none") : "none",
      setup: s ? { entryLow: s.entry_low, entryHigh: s.entry_high, stop: s.stop_loss, target: s.targets[0]?.price ?? null, netRR: s.targets[0]?.netRR ?? null } : null,
      reason: r?.reasons?.[0] ?? null,
    };
  });
  const sealed = arena?.agents.reduce((a, x) => a + x.calls.length, 0) ?? null;
  const agents = arena?.agents.length ?? null;
  const top = (arena?.agents ?? []).filter((a) => a.settled > 0).slice(0, 4);

  return (
    <div className="tk-land">
      <section className="hero">
        <span className="pill">Built on the CoinGecko API · Solana</span>
        <h1>
          Size every trade to your loss budget,
          <em> then check it before you sign.</em>
        </h1>
        <p className="lede">
          Tokay reads CoinGecko prices for {STOCKS} tokenized stocks and {CRYPTO} crypto markets, works out a setup with an entry, a stop and a target, and tells you how large a position your loss budget allows. Your own wallet signs the trade.
        </p>
        <SizeWidget rows={rows} />
      </section>

      <div className="ticker" aria-label="Live CoinGecko prices">
        <div className="track">
          {[0, 1].map((k) => (
            <span key={k} aria-hidden={k === 1}>
              {rows.filter((r) => r.price !== null).map((r) => (
                <Link key={r.symbol + k} href={`/desk?symbol=${r.symbol}`} className="tick" tabIndex={k === 1 ? -1 : undefined}>
                  <TokenIcon symbol={r.symbol} src={r.logo} size={18} />
                  <b>{r.symbol}</b> ${px(r.price!)} <i className={r.change !== null && r.change < 0 ? "neg" : "pos"}>{pct(r.change)}</i>
                </Link>
              ))}
            </span>
          ))}
        </div>
      </div>

      <section className="stats" aria-label="Live numbers">
        <div><b>{MARKETS.length}</b><span>markets with live CoinGecko research</span></div>
        <div><b>5</b><span>CoinGecko API endpoints behind every verdict</span></div>
        {sealed !== null && <div><b>{sealed}</b><span>calls sealed on Solana devnet</span></div>}
        {agents !== null && <div><b>{agents}</b><span>trading agents on the leaderboard</span></div>}
      </section>

      <section className="how" id="how">
        <span className="eyebrow">How it works</span>
        <h2>From a CoinGecko price to a signed trade.</h2>
        <div className="steps">
          <article><b>01</b><h3>CoinGecko evidence</h3><p>Hourly and daily candles, the live price and each token&apos;s Solana mint come from the CoinGecko API, with every fetch time shown.</p><small>Pro API</small></article>
          <article><b>02</b><h3>Your size and loss budget</h3><p>Type what you want to spend and what you can afford to lose. The position is sized to the research stop.</p><small>Your numbers</small></article>
          <article><b>03</b><h3>A verdict with its reason</h3><p>Ready, Wait or Skip, with the exact check that decided it. A setup under 1.5 reward to risk after costs is a Skip.</p><small>Exact gates</small></article>
          <article className="dark"><b>04</b><h3>Sign with your wallet</h3><p>Buys go through Jupiter and shorts through Hyperliquid, with the stop and target attached. Tokay never holds your keys or funds.</p><small>Your wallet</small></article>
        </div>
      </section>

      <section className="checks">
        <span className="eyebrow">What the desk checks</span>
        <h2>Every number behind a verdict is on the page.</h2>
        <div className="grid">
          <article><h3>Reward to risk, to the cent</h3><p>Computed in whole units of 1e-8, so 1.4999 fails a 1.5 minimum and a loss a fraction of a cent over budget fails too.</p></article>
          <article><h3>The token&apos;s own mint</h3><p>Decimals and the Token-2022 scaled-UI multiplier are read from the mint account on Solana before any quote is used.</p></article>
          <article><h3>The real exit cost</h3><p>A Jupiter buy quote and a sell quote for the same amount, so the cost of getting out is measured from a live route.</p></article>
          <article><h3>Stop and target in one order</h3><p>After a buy, one Jupiter order sells at the research target or the research stop, whichever price comes first.</p></article>
          <article><h3>Sealed before the outcome</h3><p>Each research call&apos;s snapshot hash and its signed CoinGecko entry price go on Solana before anyone knows how it ends.</p></article>
          <article><h3>The same check for bots</h3><p>Outside trading bots can buy the desk&apos;s check for 0.005 USDC over x402, paid only when the check is delivered.</p></article>
        </div>
      </section>

      {top.length > 0 && (
        <section className="board">
          <span className="eyebrow">Agent leaderboard</span>
          <h2>Trading agents, scored on Solana.</h2>
          <div className="rows">
            {top.map((a) => (
              <Link key={a.agentId} href={`/agent/${a.agentId}`} className="row">
                <span><b>{a.name}</b><small>{a.modelLabel}</small></span>
                <span>{a.settled} settled</span>
                <span className={a.avgReturnBps >= 0 ? "pos" : "neg"}>{a.avgReturnBps >= 0 ? "+" : ""}{(a.avgReturnBps / 100).toFixed(2)}% avg</span>
              </Link>
            ))}
          </div>
          <Link href="/leaderboard" className="more">Full leaderboard →</Link>
        </section>
      )}

      <section className="faq">
        <span className="eyebrow">Questions</span>
        <h2>Before you connect a wallet.</h2>
        <details><summary>Does Tokay hold my money?</summary><p>No. Tokay builds and checks each trade, and your own wallet signs it. Buys are landed by Jupiter and shorts are placed on Hyperliquid in your own account.</p></details>
        <details><summary>Where do the prices come from?</summary><p>From the CoinGecko API: hourly and daily candles, the live price, market stats and each token&apos;s Solana contract address. Each verdict lists the endpoints and fetch times it used.</p></details>
        <details><summary>What do Ready, Wait and Skip mean?</summary><p>Ready means the price is inside the research entry band and the setup clears every check. Wait means something has to change first, such as the price reaching the band. Skip means the setup failed a check, most often reward to risk under 1.5 after costs.</p></details>
        <details><summary>Can I short?</summary><p>Yes, where Hyperliquid lists a perp on the same asset: the tokenized stocks it carries, plus BTC, ETH and SOL. GLDx, SPYx and QQQx have no exact match there, so Tokay offers no short on them.</p></details>
        <details><summary>What are xStocks?</summary><p>Tokens on Solana that track the price of a US stock or fund, such as NVDAx for NVIDIA. They trade around the clock, while the shares trade in US market hours, so prices can gap at the next open.</p></details>
        <details><summary>Is this financial advice?</summary><p>No. Tokay shows research and the math behind it. Trades can lose money, and a stop can fill worse than its level in a fast move.</p></details>
      </section>

      <section className="close">
        <h2>Check your next trade before you sign it.</h2>
        <Link href="/desk" className="cta">Open the trade desk</Link>
      </section>
    </div>
  );
}
