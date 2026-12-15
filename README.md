# Tokay Terminal

**Are you overpaying for that tokenized stock?**

Tokenized stocks (xStocks) trade 24/7 on Solana, but nothing tells you whether the token is priced above the real share. Tokay compares every xStock with the live price of the perp that tracks its share, sizes your trade to what you can afford to lose, shows the cost to get out, and lets you buy with your stop and target set, signed by your own wallet.

Built for **Long Tail: A CoinGecko API Hackathon** (Superteam Earn, December 2026), track **Trading & Financial Markets with CoinGecko Data**. Price data by [CoinGecko](https://www.coingecko.com/en/api).

Live app: https://tokay-terminal.onrender.com · Solana program (devnet): `7HdBHzeRpE1s2RH9AGXXwdHHGnjpvH37obYUZuwhB3Gd`

## Why it matters, measured

Every hour from May 20 to December 15, 2026, for the 11 xStocks with an exact Hyperliquid perp (CoinGecko hourly closes against Hyperliquid hourly closes, matched by close time):

| Bought at | Hours | Avg premium paid | Premium 24 h later | Token vs the real share, next 24 h | Gap shrank |
| :-- | --: | --: | --: | --: | --: |
| More than 0.5% above fair value | 975 | +1.39% | +0.48% | **−0.90%** | 88.3% |
| Same, without AMDx | 315 | +0.64% | +0.22% | **−0.43%** | 95.6% |
| Within 0.5% of fair value | 53,063 | +0.05% | +0.05% | +0.00% | 49.5% |
| More than 0.5% below fair value | 683 | −1.37% | −0.15% | **+1.25%** | 12.2% |

All 11 stocks underperformed their share after trading above fair value. Hourly observations overlap, so they are not independent samples. Rerun with `npx tsx scripts/backtest-fair-value.ts`; the output is `proofs/backtest/fair-value.json`.

## How it works

1. **Screener** (`/`). All 14 xStocks with CoinGecko price, 24 h change, volume and market cap, the fair value from the perp, and the premium or discount. Sort by most overpriced, biggest discount, top gainers or most traded.
2. **Trade check** (`/desk`). Pick a stock, enter what you want to spend and the most you can lose. Tokay gets a live Jupiter quote to buy that size and to sell it back, checks the token's Token-2022 mint, and answers **Fits budget**, **Wait**, **Skip** or **Unavailable** with the reason. A buy whose all-in price is more than 0.5% above fair value waits. Simple view by default, Pro view for every number.
3. **Buy with your stop and target.** Your wallet signs a Jupiter swap that Tokay built only after its own check passed, then one Jupiter Trigger OCO order sells at the target or the stop, whichever comes first. Tokay never holds keys or funds.
4. **Proof.** Setups from the research engine are sealed on Solana with a CoinGecko entry price before the outcome, and the [track record](https://tokay-terminal.onrender.com/track-record) shows every backtest, losses included.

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
- **Jupiter Swap API v2 `/order`, quotes.** The desk's live quotes send no `taker`, so the response has no transaction (the code rejects one if present). Route fees and price impact are inside the quoted price; nothing is added on top.
- **x402 on Solana devnet.** `POST /api/v1/check` sells the desk's full pre-trade check (research state, live route cost, Token-2022 mint audit, exact R gate, loss-budget sizing) to outside bots for $0.005 USDC, settled only when the check is delivered. `POST /api/v1/setups` sells a fresh research setup for $0.01 USDC. A pending receipt is stored before settlement, the receipt id derives from the buyer's payment signature (so a dropped connection is recoverable), and a retry never settles twice.

## Fair value

Market makers price an ETF against what it holds. Tokay does the same for a tokenized stock: its fair value is the median live price of the perps that track the share: the mapped Hyperliquid perp (its own API, 30 s cache) and any perp CoinGecko `/derivatives` lists for the same share (60 s cache). GLDx, SPYx and QQQx have no exact perp, so they show none. The screener shows each token's premium or discount, and the desk holds a buy whose all-in quoted price is more than 0.5% above fair value. The test above is why.

## Trading with your own wallet

Tokay builds and checks every trade; the user's own wallet signs it. Tokay never holds a key or funds.

- **Buy (longs), Jupiter Swap API v2 `/order` + `/execute`, mainnet.** The server builds the order only when its own trade check for that exact size and loss budget says *Fits budget*. Before the transaction is shown it is verified: USDC in equals the size, the output is the verified mint, the user's wallet is a required signer, and the amount out is within 2% of the checked quote. `/execute` accepts only orders this server issued, for the same wallet, with the message bytes unchanged.
- **Bracket (stop + target), Jupiter Trigger API v2 OCO.** After a buy, one OCO order sells the tokens at the research target or the research stop, whichever comes first. The server checks the take-profit and stop equal the research's own levels, the token is the verified mint, and the order expires no later than the setup. Needs `JUPITER_API_KEY`.
- **Short, Hyperliquid perps.** Short setups route to Hyperliquid where it lists the same asset (the `xyz` stock perps, and BTC, ETH, SOL). GLDx, SPYx and QQQx have no exact perp there, so they get no short. The server plans the exact orders: entry only inside the research band, size from the loss budget at the research stop, net reward/risk at least 1.5 after costs, isolated leverage at most 3x, reduce-only take-profit and stop attached. The user's EVM wallet approves a trading key that can trade but not withdraw, valid 7 days and kept only in that browser.

## Rules that keep the numbers honest

- **Exact gates.** Reward/risk and budget comparisons use integer 1e-8 units, never rounded floats: 1.4999R fails a 1.5R minimum, and a loss a fraction of a cent over budget fails. Displayed R is truncated, never rounded up.
- **One target at a time.** Each target is gated on its own. A failing T1 keeps its label and reason in the rules check, and a further target never stands in for a nearer one.
- **Direction is separate from readiness.** A short setup is never offered as a spot buy.
- **Stale evidence is never actionable.** The desk re-checks the age of the CoinGecko price (10 min), the research (30 min) and the route quote (30 s) against the clock on every tick, so a page left open falls back to Unavailable.
- **Shared and personal stay apart.** *Ready* is shared research state; *Fits budget* is one trader's what-if and is never sealed.
- **Expiry scores are not stop or target outcomes.** A sealed call is scored at its horizon from CoinGecko's price. It does not claim the stop or target was touched first.

## Known limits

- Solana **devnet** for the arena and x402; arena calls are paper results only. Desk trades are real **mainnet** trades signed by the user's own wallet; the signing path was tested up to the wallet signature, not with a funded live trade.
- A stop, on Jupiter or Hyperliquid, is not guaranteed: a fast move or a gap can fill it worse, or not at all.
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
