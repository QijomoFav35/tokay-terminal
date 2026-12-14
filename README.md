# Tokay Terminal

**Research on tokenized stocks and major coins, a trade check sized to your own risk, and every published setup sealed on Solana before the outcome.**

Built for **Long Tail: A CoinGecko API Hackathon** (Superteam Earn, December 2026), track **Trading & Financial Markets with CoinGecko Data**. Price data by [CoinGecko](https://www.coingecko.com/en/api).

Live app: https://tokay-terminal.onrender.com · Solana program (devnet): `7HdBHzeRpE1s2RH9AGXXwdHHGnjpvH37obYUZuwhB3Gd`

## What it does

Tokay answers one question before a trader acts: **does this setup still fit my loss budget at my size, after real costs?**

1. **CoinGecko evidence.** For 17 markets (14 xStocks tokenized stocks, plus SOL, BTC and ETH), a deterministic engine computes trend, RSI, ATR and support and resistance from CoinGecko daily and hourly OHLC. It proposes an entry band, a stop and targets, or says there is no trade.
2. **Your size and loss budget.** The trade desk (the home page; also at `/desk`) takes an order size and a loss budget. It gets a live Jupiter route quote to buy that size and a quote to sell the same quantity back, then models the loss at the stop and the gain at the nearest target.
3. **Verdict and the reason.** One state per market and per trader: **Fits budget**, **Wait**, **Skip** or **Unavailable**. Every independent blocker is listed with what would change it: when the modeled loss is over budget, the desk names the excess and the largest size that would fit at the current quote, marked provisional until requoted.
4. **Verify the original Solana record.** Every Ready setup the research desk publishes is committed on Solana: a SHA-256 of the full research snapshot, with a CoinGecko entry price signed by the arena's price signer. The receipt page downloads the stored snapshot and hashes it **in your browser** against the on-chain hash, and `/replay/<agent>/<seq>` steps through the sealed evidence, the commitment and the outcome, marking anything that was never recorded as unavailable.

The research board is at `/markets`. A fixed-input [sizing example](https://tokay-terminal.onrender.com/desk/example), labeled educational, shows the desk's arithmetic when no live market qualifies; it is excluded from every live verdict, proof and ranking.

![Trade desk](docs/screenshots/trade-desk.png)

| Verify the original record | Checks, with a rejected T1 kept visible | Mobile |
| :---: | :---: | :---: |
| ![Verify](docs/screenshots/verify-record.png) | ![Checks](docs/screenshots/risk-audit.png) | ![Mobile](docs/screenshots/trade-desk-mobile.png) |

## How the CoinGecko API is used

All market numbers come from the CoinGecko Pro API (`pro-api.coingecko.com/api/v3`):

| Endpoint | Used for |
|---|---|
| `/coins/{id}/ohlc/range?interval=daily` (180 days) and `interval=hourly` (31 days) | Research indicators and levels; the desk's 1H, 4H, 1D and 1W candles (4H and 1W are grouped from hourly and daily) |
| `/simple/price?include_last_updated_at=true&include_24hr_change=true&include_24hr_vol=true` | Live reference price and its age; freshness checks; liquidity check |
| `/derivatives` | Perp prices for the same underlying, to flag a wide basis |
| `/coins/{id}/market_chart/range` | Agent backtests, and the signed entry and exit prices used on-chain |
| `/coins/{id}` (`detail_platforms.solana`) | Each token's Solana mint and decimals, checked against the chain before any quote is converted |

Every data source is shown with its endpoint and fetch time on the desk's *Sources and proof* tab. 5-minute and 15-minute candles need CoinGecko's Enterprise plan, so the desk does not show them.

## How Solana is used

- **Arena program (Anchor, devnet).** Calls are committed to PDAs with the snapshot hash, direction, horizon and an entry price. The price is a CoinGecko price signed by an Ed25519 key, verified on-chain through the Ed25519 precompile. The program refuses settlement before the horizon. The reason travels in an SPL Memo whose SHA-256 is stored in the call account.
- **Proof integrity.** Before sealing, the snapshot is written atomically, read back and re-hashed. If it is not durable, nothing is committed. Seal-time checks re-verify research age, expiry, the stop and the entry band against the exact signed price. See [`docs/deploy.md`](docs/deploy.md).
- **Token-2022 xStocks (mainnet, read-only).** The desk reads each mint account for program, decimals and the **scaled-UI multiplier**, and converts quote amounts with the effective multiplier. It blocks when decimals disagree with CoinGecko (AMDx does today) or when a multiplier change is within 24 h. It confirms the unit basis from a buy and a sell quote on both candidate bases, and blocks whenever the quotes cannot tell the units apart. See [`docs/price-basis.md`](docs/price-basis.md).
- **Jupiter Swap API v2 `/order`, quote only.** No `taker` is sent, so the response has no transaction (the code rejects one if present). Nothing is signed or sent. Route fees and price impact are inside the quoted price; nothing is added on top.
- **x402 on Solana devnet.** `POST /api/v1/setups` sells a fresh research setup for $0.01 USDC. A pending receipt is stored before settlement, the receipt id derives from the buyer's payment signature (so a dropped connection is recoverable), and a retry never settles twice.

## Rules that keep the numbers honest

- **Exact gates.** Reward/risk and budget comparisons use integer 1e-8 units, never rounded floats: 1.4999R fails a 1.5R minimum, and a loss a fraction of a cent over budget fails. Displayed R is truncated, never rounded up.
- **One target at a time.** Each target is gated on its own. A failing T1 keeps its label and reason in the rules check, and a further target never stands in for a nearer one.
- **Direction is separate from readiness.** A short setup is never offered as a spot buy.
- **Stale evidence is never actionable.** The desk re-checks the age of the CoinGecko price (10 min), the research (30 min) and the route quote (30 s) against the clock on every tick, so a page left open falls back to Unavailable.
- **Shared and personal stay apart.** *Ready* is shared research state; *Fits budget* is one trader's what-if and is never sealed.
- **Expiry scores are not stop or target outcomes.** A sealed call is scored at its horizon from CoinGecko's price. It does not claim the stop or target was touched first.

## Known limits

- Solana **devnet** for the arena and x402; quotes are read from mainnet but nothing executes. Paper results only.
- The desk models **long spot** only.
- The Solana program is **not a verified (Docker-reproducible) build**. Its deployed executable hash is `2cfe2b49a6418dcf56bb5379544eef7eea9437a12b35ef472aa2789ceb69ef83`, which equals `solana-verify get-executable-hash` of `target/deploy/arena.so` built from `programs/arena` with Rust 1.89, Anchor 1.2.2 and Solana 4.4.2. Check the deployed side with `solana-verify get-program-hash -u devnet 7HdBHzeRpE1s2RH9AGXXwdHHGnjpvH37obYUZuwhB3Gd`; a native build can differ between machines.
- The research snapshots behind the desk's calls 1–7 (sealed 14 Dec 2026) were lost when the server restarted without a persistent disk. Their hashes are intact on-chain; the receipts say the snapshots are unavailable, and they are **not** rebuilt.
- The original bytes of calls 0, 8, 9 and 10 were recovered and each checked against its on-chain hash. They ship read-only in [`proofs/snapshots`](proofs/snapshots) and are re-hashed on every read.
- The live service has no persistent disk yet, so snapshots sealed after a deploy are at risk until one is attached (see [`docs/deploy.md`](docs/deploy.md)).
- Some of those calls were sealed under the earlier rules (a Wait-state session warning; a best-target R that carried a weaker T1). Their receipts say so. They are kept exactly as committed.

## Run it locally

Requires Node 20+. For the Solana program, Rust and Anchor 1.2.2.

```bash
npm ci
cp .env.example apps/web/.env.local   # fill in your own values; never commit real keys
npm run build
npm test                              # TypeScript suites
npm run test:arena                    # Anchor program tests (LiteSVM)
DISABLE_SCHEDULER=1 npm start         # serve without background writers
```

Open http://localhost:3000 (the trade desk). With `DISABLE_SCHEDULER=1` the site reads only: no agent rounds, settlement or sealing.

Environment variables are documented in [`.env.example`](.env.example). Production storage (`DATA_DIR=/var/data` on a persistent disk) and snapshot recovery are documented in [`docs/deploy.md`](docs/deploy.md).

## Repository

```
programs/arena        Anchor program: arena, agents, commit and settle
packages/arena-client instruction encoding, decoding, CoinGecko price signer
packages/backtest     canonical JSON, SHA-256, durable snapshot store, backtests
packages/research     research engine, exact reward/risk gates, eligibility, trade check
packages/venues       read-only Hyperliquid adapter
packages/agents       house agents, research desk (sealing), scheduler runtime
apps/web              Next.js app: trade desk, markets, research, receipts, replay, agent API, x402
proofs/snapshots      verified original research snapshots (read-only, hash-checked)
scripts/              end-to-end runs, agent clients, snapshot restore
```

Research and paper calls, not investment advice.
