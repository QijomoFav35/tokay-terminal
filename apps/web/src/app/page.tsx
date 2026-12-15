import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import Image from "next/image";
import { LiveFeed } from "@/components/LiveFeed";
import { Reveal } from "@/components/Reveal";
import { UNDERLYINGS } from "@/lib/options-server";
import { BarChart3, Bot, Boxes, Github, KeyRound, LineChart, ListChecks, Play, Wallet, Receipt, ShieldCheck, Vault } from "lucide-react";
import "./options.css";
import "./landing.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { alternates: { canonical: "/" } };

function load<T>(dir: string, name: string): T | null {
  for (const base of [join(process.cwd(), "proofs", dir), join(process.cwd(), "..", "..", "proofs", dir)]) {
    try { return JSON.parse(readFileSync(join(base, name), "utf8")) as T; } catch { /* next */ }
  }
  return null;
}

const PROGRAM = "8N1ih8irEuAST5UX3StAA7HzucSdgHu5n9KHSwenWGJj";
const REPO = "https://github.com/QijomoFav35/tokay-terminal";

export default function Landing() {
  const replay = load<{ overall: { after: { contracts: number; poolResultPerContractUsd: number; ci95: [number, number] } }; shipGate: { maxCalibrationErrorPts: number } }>("options", "pricing-replay.json");
  const a = replay?.overall.after;
  return (
    <div className="ld">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@type": "WebApplication", name: "Tokay", url: "https://tokay-terminal.onrender.com", applicationCategory: "FinanceApplication", operatingSystem: "Web", description: "Capped calls and puts on 11 US stocks, 24/7 on Solana devnet, priced with CoinGecko and Hyperliquid data and settled on the real share price.", offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } }) }} />
      <section className="ld-hero">
        <div className="ld-hero-copy">
          <h1>US stock options, 24/7 on Solana.</h1>
          <p className="ld-lede">Your loss is capped at what you pay. Settled on the real share price.</p>
          {a && <p className="ld-strip">{a.contracts.toLocaleString("en-US")} contracts replayed before launch · 11 stocks · any hour, any day · Solana devnet</p>}
          <div className="ld-cta">
            <Link href="/trade" className="ld-btn">Start trading</Link>
            <Link href="/proof" className="ld-btn ghost">See the proof</Link>
          </div>
          <p className="ld-note"><Wallet aria-hidden size={15} /> Any Solana wallet on devnet · free test USDC</p>
        </div>
        <Link href="/trade" className="ld-shot" aria-label="Open the trade ticket">
          <Image src="/ticket.png" alt="The trade ticket: a list of stocks, a payoff chart, and what you pay, can win and break even at" width={1112} height={575} priority sizes="(max-width: 900px) 100vw, 640px" />
        </Link>
      </section>

      <div className="ld-dark-live"><LiveFeed compact /></div>

      <section className="ld-marquee" aria-label="Stocks you can trade">
        <div className="ld-track">
          {[...UNDERLYINGS, ...UNDERLYINGS].map((u, k) => (
            <Link key={k} href={`/trade?symbol=${u.symbol}`} className="ld-chip" aria-hidden={k >= UNDERLYINGS.length ? true : undefined} tabIndex={k >= UNDERLYINGS.length ? -1 : undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/logos/${u.symbol}.png`} alt="" width={28} height={28} />
              <b>{u.underlying}</b><span>{u.name}</span>
            </Link>
          ))}
        </div>
      </section>

      <Reveal className="ld-steps" aria-label="How a trade works">
        <h2>How a trade works</h2>
        <ol>
          <li><i>01</i><b>Pick</b><span>Stock, call or put, strike, 1 hour or 1 day.</span></li>
          <li><i>02</i><b>Sign</b><span>One wallet signature. The full payout is locked at once.</span></li>
          <li><i>03</i><b>Settle</b><span>Paid to your wallet at expiry, on the share price.</span></li>
        </ol>
      </Reveal>

      <Reveal className="ld-risk">
        <h2>Risk, handled on chain</h2>
        <div className="ld-cards">
          <div><ShieldCheck aria-hidden /><h3>Loss capped</h3><p>You can lose only what you pay. No liquidations.</p></div>
          <div><Vault aria-hidden /><h3>Payouts locked</h3><p>Limits: 2% per contract, 15% per stock, 50% in total.</p></div>
          <div><KeyRound aria-hidden /><h3>Signed quotes</h3><p>Forged, expired or reused quotes are refused. <a href={`${REPO}#demo-cases-real-runs-on-devnet`}>See it</a></p></div>
          <div><BarChart3 aria-hidden /><h3>Tested first</h3><p>{a ? <>{a.contracts.toLocaleString()} contracts replayed, odds within {replay!.shipGate.maxCalibrationErrorPts.toFixed(1)} pts.</> : "Replayed before launch."} <Link href="/proof">Proof</Link></p></div>
        </div>
      </Reveal>

      <Reveal className="ld-agents">
        <Bot aria-hidden className="ld-agents-icon" />
        <div>
          <h2>Agents trade here too</h2>
          <p>Nine house agents buy through the same quotes. Build your own in a minute.</p>
        </div>
        <Link href="/agents" className="ld-btn ghost">See the agents</Link>
      </Reveal>

      <Reveal className="ld-judges" id="judges">
        <h2>For judges</h2>
        <div className="ld-jgrid">
          <Link href="/trade"><Play aria-hidden /><b>Try it</b><span>Two minutes, free test USDC</span></Link>
          <Link href="/proof"><LineChart aria-hidden /><b>Pricing replay</b><span>Scored on months it never saw</span></Link>
          <a href={`https://explorer.solana.com/address/${PROGRAM}?cluster=devnet`}><Boxes aria-hidden /><b>Program</b><span>Live on Solana devnet</span></a>
          <a href={`${REPO}#demo-cases-real-runs-on-devnet`}><Receipt aria-hidden /><b>Demo transactions</b><span>Buys, settles, refused quotes</span></a>
          <Link href="/portfolio"><ListChecks aria-hidden /><b>Every position</b><span>Read from chain</span></Link>
          <a href={REPO}><Github aria-hidden /><b>Code</b><span>README, tests, threat model</span></a>
        </div>
      </Reveal>
    </div>
  );
}
