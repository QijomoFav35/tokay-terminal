import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import { LiveFeed } from "@/components/LiveFeed";
import "./options.css";
import "./landing.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Tokay · options on the real share price",
  description: "Calls and puts on NVIDIA, Tesla and nine more stocks, 24/7 on Solana devnet. The most you can lose is what you pay. Every contract settles on the real share price, never on the token.",
};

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
  const drift = load<{ overpriced: { hours: number; avgTokenMinusPerpPct: number; shareWherePremiumShrankPct: number } }>("backtest", "fair-value.json");
  const a = replay?.overall.after;
  return (
    <div className="ld">
      <section className="ld-hero">
        <div className="ld-hero-copy">
          <p className="ld-kicker">Calls and puts on NVIDIA, Tesla, Apple and eight more</p>
          <h1>US stock options, 24/7 on Solana.</h1>
          <p className="ld-lede">
            The most you can lose is what you pay, and nothing can liquidate you. Every contract settles on the price of the stock itself, never on the token that tracks it.
          </p>
          {a && <p className="ld-strip">{a.contracts.toLocaleString("en-US")} contracts replayed before launch · 11 stocks · any hour, any day · Solana devnet</p>}
          <div className="ld-cta">
            <Link href="/trade" className="ld-btn">Start trading</Link>
            <Link href="/proof" className="ld-btn ghost">See the proof</Link>
          </div>
          <p className="ld-note">Free test USDC on the trade page. Any Solana wallet set to devnet.</p>
        </div>
        <Link href="/trade" className="ld-shot" aria-label="Open the trade ticket">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/ticket.png" alt="The trade ticket: a list of stocks, a payoff chart, and what you pay, can win and break even at" width={1112} height={575} />
        </Link>
      </section>

      <LiveFeed compact />

      <section className="ld-why">
        <h2>Why settle on the share, not the token</h2>
        <p>
          Tokenized stocks trade around the clock and drift from the share they track.
          {drift && <> Since May, xStocks bought more than 0.5% above the share&apos;s price did <b>{Math.abs(drift.overpriced.avgTokenMinusPerpPct).toFixed(2)}% worse</b> than the share over the next day, and the gap closed <b>{drift.overpriced.shareWherePremiumShrankPct.toFixed(0)}% of the time</b>.</>}
          {" "}An option settled on the token carries that drift into your payout. Tokay prices on the share (the median of the Hyperliquid stock perp and the perps CoinGecko lists) and settles on the Hyperliquid stock perp, averaged minute by minute over the last 30 minutes before expiry.
        </p>
      </section>

      <section className="ld-steps" aria-label="How a trade works">
        <h2>How a trade works</h2>
        <ol>
          <li><b>Pick</b><span>A stock, call or put, a strike and 1 hour or 1 day. The ticket shows your cost, your best case, breakeven and the odds.</span></li>
          <li><b>Sign</b><span>One wallet signature. The program checks our signed quote, takes the premium and locks the full payout in the pool.</span></li>
          <li><b>Settle</b><span>At expiry the contract settles on the share price and pays your wallet. Anyone can settle it; if nobody does in a day, you get your premium back.</span></li>
        </ol>
      </section>

      <section className="ld-risk">
        <h2>Risk, handled on chain</h2>
        <div className="ld-grid">
          <div><h3>Your loss is capped</h3><p>The most you can lose is the price you see. Nothing is borrowed, nothing can be liquidated.</p></div>
          <div><h3>The pool can always pay</h3><p>Every contract&apos;s full payout is locked the moment it is sold, with limits of 2% per contract, 15% per stock and 50% in total.</p></div>
          <div><h3>Quotes cannot be faked</h3><p>The program refuses a quote that is forged, changed, expired, reused or signed for another wallet. <a href={`${REPO}#demo-cases-real-runs-on-devnet`}>See refused attempts on chain</a>.</p></div>
          <div><h3>Prices were tested first</h3><p>{a ? <>{a.contracts.toLocaleString()} contracts replayed on months the pricing never saw: the pool kept +${a.poolResultPerContractUsd.toFixed(2)} a contract, and the odds shown matched outcomes within {replay!.shipGate.maxCalibrationErrorPts.toFixed(1)} points.</> : "Replayed on months the pricing never saw."} <Link href="/proof">Details</Link>.</p></div>
        </div>
      </section>

      <section className="ld-agents">
        <div>
          <h2>Agents trade here too</h2>
          <p>Nine house agents, each an experiment with one written rule and a check against the stock&apos;s own history, decide every 15 to 60 minutes and buy through the same signed quote you get. Build your own in a minute: pick stocks, a rule, an expiry and a size. Every result is read from chain.</p>
        </div>
        <Link href="/agents" className="ld-btn ghost">See the agents</Link>
      </section>

      <section className="ld-judges" id="judges">
        <h2>For judges</h2>
        <p className="ld-sub">Everything below can be checked without trusting us.</p>
        <ul>
          <li><Link href="/trade">Try it</Link><span>Connect a devnet wallet, get 1,000 test USDC, buy a contract. Two minutes.</span></li>
          <li><Link href="/proof">Pricing replay</Link><span>Tuned on May–September, scored on October–December. What failed is listed too.</span></li>
          <li><a href={`https://explorer.solana.com/address/${PROGRAM}?cluster=devnet`}>Program on devnet</a><span>Buy, settle and refund instructions; 19 tests with real signature checks.</span></li>
          <li><a href={`${REPO}#demo-cases-real-runs-on-devnet`}>Demo transactions</a><span>Buys, an automatic settlement, and forged, misdirected and reused quotes refused.</span></li>
          <li><Link href="/portfolio">Every position</Link><span>Read straight from chain, with explorer links.</span></li>
          <li><a href={REPO}>Code and README</a><span>Runs from a clean clone. Architecture plan and threat model included.</span></li>
        </ul>
      </section>
    </div>
  );
}
