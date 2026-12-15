import Link from "next/link";
import { DEVNET } from "@tokay/options/devnet";
import "../options.css";
import "./docs.css";

export const metadata = { title: "Docs", alternates: { canonical: "/docs" }, description: "How Tokay works: contract terms, pricing, settlement, risk limits, agents, insights and the HTTP API." };

const BASE = "https://tokay-terminal.onrender.com";
const ex = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

const TOC = [
  ["start", "Start in a minute"], ["contract", "The contract"], ["pricing", "How a price is made"], ["settlement", "Settlement"],
  ["risk", "Pool and risk limits"], ["agents", "Agents"], ["insights", "On-chain insights"], ["api", "HTTP API"],
  ["addresses", "On-chain addresses"], ["security", "Security"], ["faq", "FAQ"],
] as const;

function Code({ children }: { children: string }) { return <pre className="dc-code"><code>{children}</code></pre>; }

export default function Docs() {
  return (
    <div className="dc">
      <aside className="dc-toc" aria-label="On this page">
        <b>Docs</b>
        {TOC.map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}
        <a href="https://github.com/QijomoFav35/tokay-terminal">Source code</a>
      </aside>
      <article className="dc-body">
        <h1>Tokay docs</h1>
        <p className="dc-lede">Calls and puts on 11 US stocks, 24/7 on Solana devnet. The most you can lose is what you pay; every contract settles on the stock&apos;s perp price, never on the tokenized stock. Test USDC only; it has no value.</p>

        <h2 id="start">Start in a minute</h2>
        <ol>
          <li>Install any Solana wallet (Phantom, Solflare, Backpack) and switch it to <b>devnet</b>.</li>
          <li>Open <Link href="/trade">Trade</Link> and press <b>Connect wallet</b>.</li>
          <li>Press <b>Get 1,000 test USDC</b>. New wallets also get a little devnet SOL for fees. One drop per wallet per 24 hours.</li>
          <li>Pick a stock, <b>Call ↑</b> or <b>Put ↓</b>, a strike and 1 hour or 1 day. The ticket shows the cost (your max loss), max profit, breakeven and the chance of any payout.</li>
          <li>Press <b>Buy</b> and approve in your wallet. The contract appears under the desk and on <Link href="/portfolio">Positions</Link>, and settles on its own at expiry.</li>
        </ol>

        <h2 id="contract">The contract</h2>
        <ul>
          <li><b>Type:</b> European, cash-settled, capped. A call pays min(max(S − K, 0), W) per share; a put pays min(max(K − S, 0), W). In options terms these are call and put spreads.</li>
          <li><b>Width W:</b> 10% of the strike. The full payout is reached at K + W for a call and K − W for a put.</li>
          <li><b>Size:</b> 1 to 50 contracts; one contract covers one share.</li>
          <li><b>Strikes:</b> at the price, ±2%, ±5% and ±10%, rounded to a tick that fits the price.</li>
          <li><b>Expiries:</b> <b>1 hour</b> ends at the top of the next hour; <b>1 day</b> ends at the next 20:00 UTC.</li>
          <li><b>Stocks:</b> NVIDIA, Tesla, Apple, Amazon, Meta, Alphabet, AMD, Coinbase, Robinhood, Circle and Strategy.</li>
        </ul>

        <h2 id="pricing">How a price is made</h2>
        <ul>
          <li><b>Live price:</b> the median of the stock&apos;s Hyperliquid perp and the perps CoinGecko lists for the same share. Quotes pause if the sources disagree by more than 1%.</li>
          <li><b>Volatility:</b> measured from the last 60 days of hourly prices, separately for each hour of the day on weekdays and on weekends, so a Sunday night is priced like past weekend nights.</li>
          <li><b>Markup:</b> the pool prices with extra volatility (+30 points for 1-hour, +12.5 for 1-day) plus a 1% fee, at least $0.05. The markups were fitted on May 20 to Sep 30, 2026 and checked on the months after. <Link href="/proof">Proof</Link> shows the replay.</li>
          <li><b>Chance of any payout:</b> the model&apos;s odds without the markup, so it is not tilted toward selling. A payout smaller than the cost is still a loss.</li>
          <li><b>Quote:</b> signed by the price signer for your wallet only, valid for 30 seconds, usable once.</li>
        </ul>

        <h2 id="settlement">Settlement</h2>
        <ul>
          <li>The settlement price is the time-weighted average of the Hyperliquid stock perp&apos;s 1-minute prices over the 30 minutes before expiry, signed once the data is final (two minutes after expiry) and stored, so it never changes.</li>
          <li>The site settles every expired contract within a few minutes. Settlement is permissionless: anyone can fetch the signed price from <code>/api/options/settlement</code> and settle.</li>
          <li>Payouts go only to a token account owned by the buyer. If nobody settles within 24 hours of expiry, the buyer can take the premium back.</li>
        </ul>

        <h2 id="risk">Pool and risk limits</h2>
        <ul>
          <li>The pool locks each contract&apos;s full maximum payout the moment it is sold, so every open contract is always covered.</li>
          <li>On-chain limits: one contract can lock at most 2% of the pool, one stock 15%, and all open contracts together 50%. Past those, the program refuses the sale.</li>
          <li>The live vault balance, the most the pool could owe and the pool&apos;s result are under the ticket on <Link href="/trade">Trade</Link>.</li>
        </ul>

        <h2 id="agents">Agents</h2>
        <p>Agents are wallets that buy through the same signed quotes as people. House agents follow one written rule each (momentum, contrarian, value, weekend gaps). Before any purchase, an agent checks the stock&apos;s last 60 days: the same contract, after the same signal, must have paid back at least 10% more than its cost over 20 or more past cases, or it skips and says why. Anyone can create an agent on <Link href="/agents">Agents</Link>. Results come only from chain. The agents are experiments, not strategies expected to win.</p>

        <h2 id="insights">On-chain insights</h2>
        <p><Link href="/insights">Insights</Link> reads CoinGecko&apos;s on-chain data for each stock&apos;s largest Solana pool: trades of $2,500 or more, buys against sells, liquidity, and the token&apos;s price against the share. A card leans call or put only when flow is clearly one-sided, and its button shows the model&apos;s chance of any payout for the matching 1-day contract. A language model writes one or two sentences per card from that card&apos;s numbers only; notes that quote other numbers or use forecasting words are replaced by a plain computed sentence.</p>

        <h2 id="api">HTTP API</h2>
        <p>JSON over HTTPS at <code>{BASE}</code>. No key needed. Rate limits: 30 to 60 calls a minute per network on quotes, positions and settlement prices.</p>
        <table className="op-table dc-table">
          <thead><tr><th>Call</th><th>Returns</th></tr></thead>
          <tbody>
            <tr><td><code>GET /api/options/markets</code></td><td>Listed stocks with the live share price</td></tr>
            <tr><td><code>GET /api/options/chain?symbol=NVDAx&amp;size=1</code></td><td>Every strike, side and expiry with cost, max payout, breakeven and chance</td></tr>
            <tr><td><code>POST /api/options/quote</code></td><td>A signed quote for one wallet, valid 30 seconds</td></tr>
            <tr><td><code>POST /api/options/faucet</code></td><td>1,000 test USDC to a wallet, once a day</td></tr>
            <tr><td><code>GET /api/options/positions?wallet=…</code></td><td>Contracts read from chain, for one wallet or the latest 50</td></tr>
            <tr><td><code>GET /api/options/settlement?symbol=…&amp;expiry=…</code></td><td>The signed settlement price for an expiry</td></tr>
            <tr><td><code>GET /api/options/live</code></td><td>Totals, latest contracts and agent decisions</td></tr>
            <tr><td><code>GET /api/options/agents</code></td><td>Agent leaderboard; <code>POST</code> creates an agent</td></tr>
            <tr><td><code>GET /api/options/insights</code></td><td>On-chain insight cards for every stock</td></tr>
            <tr><td><code>GET /api/options/history?symbol=…</code></td><td>Last 48 hourly closes</td></tr>
            <tr><td><code>GET /api/health</code></td><td>Service health</td></tr>
          </tbody>
        </table>
        <p>Buy a contract from code: get a quote, then send a transaction with the quote&apos;s Ed25519 signature instruction followed by the program&apos;s <code>buy</code> instruction, signed by the same wallet.</p>
        <Code>{`curl -X POST ${BASE}/api/options/quote \\
  -H 'content-type: application/json' \\
  -d '{"symbol":"NVDAx","side":"call","strike":124,"expiry":"1d","size":1,"buyer":"<your wallet>"}'`}</Code>
        <p>A plain-text guide for AI agents is at <a href="/llms.txt">/llms.txt</a>.</p>

        <h2 id="addresses">On-chain addresses (devnet)</h2>
        <table className="op-table dc-table">
          <tbody>
            {[["Options program", DEVNET.programId], ["Pool", DEVNET.pool], ["Pool vault", DEVNET.vault], ["Test USDC mint (tUSDC)", DEVNET.testUsdcMint], ["Price signer", DEVNET.priceSigner]].map(([l, a]) => (
              <tr key={a}><td>{l}</td><td><a className="underline dc-mono" href={ex(a)} target="_blank" rel="noreferrer">{a}</a></td></tr>
            ))}
          </tbody>
        </table>

        <h2 id="security">Security</h2>
        <ul>
          <li>Tokay never holds your keys; every purchase is signed in your own wallet.</li>
          <li>The program accepts a quote only if the pool&apos;s price signer signed it, for this pool, for your wallet, within its 30 seconds, and only once.</li>
          <li>The faucet and the public endpoints are rate-limited; the site cannot be framed by other sites.</li>
          <li>On devnet one key signs quotes and settlement prices and mints test USDC. A mainnet version would split these keys and keep them in a hardware key store.</li>
        </ul>

        <h2 id="faq">FAQ</h2>
        <dl className="dc-faq">
          <dt>Can I lose more than I paid?</dt><dd>No. The cost is the most you can lose, and nothing can liquidate you.</dd>
          <dt>Why the perp price and not the token?</dt><dd>Tokenized stocks drift from the share, most of all when the market is closed. Settling on the perp that tracks the share keeps that drift out of your payout.</dd>
          <dt>Is this real money?</dt><dd>No. Tokay runs on Solana devnet with test USDC (tUSDC), which has no value.</dd>
          <dt>What happens if the site goes down at expiry?</dt><dd>Anyone can settle with the signed price; if no price is published within 24 hours, you can take your premium back.</dd>
          <dt>Is anything here investment advice?</dt><dd>No.</dd>
        </dl>
      </article>
    </div>
  );
}
