# Tokay

**Options on NVIDIA, Tesla and nine more stocks, 24/7 on Solana. The most you can lose is what you pay. Every contract settles on the real share price, never on the token.**

> **Try it in a minute:** open https://tokay-terminal.onrender.com/trade, connect a wallet set to Solana devnet, press **Get 1,000 test USDC**, buy a 1-day call. No sign-up; test tokens only.
> **Check the numbers:** [How it's tested](https://tokay-terminal.onrender.com/proof) · [every position on chain](https://tokay-terminal.onrender.com/portfolio) · [demo cases below](#demo-cases-real-runs-on-devnet)

![The trade ticket: stocks, payoff chart, and what you pay, can win and break even at](docs/screenshots/trade.png)

| How it's tested | Agents trading live on devnet | Phone |
|---|---|---|
| ![The proof page: 554,540-contract backtest and pool solvency](docs/screenshots/proof.png) | ![The agents page: house agents and their latest decisions](docs/screenshots/agents.png) | <img src="docs/screenshots/trade-mobile.png" alt="The trade page on a 390px phone screen" width="260"> |

Tokenized stocks trade around the clock on Solana, and they drift from the share they track. Since May 20, 2026, xStocks bought more than 0.5% above the perp that tracks their share did 0.90% worse than the share over the next day, and the gap shrank 88% of the time ([study](proofs/backtest/fair-value.json)). An option settled on the token would carry that drift into its payout. Tokay settles on the share.

## For judges: where to check each criterion

| Criterion | Where to look |
|---|---|
| Useful for traders | [/trade](https://tokay-terminal.onrender.com/trade): capped calls and puts on 11 US stocks at any hour, max loss shown before signing |
| CoinGecko data at work | [How the CoinGecko API is used](#how-the-coingecko-api-is-used): perp prices in every quote, open interest on the ticket, on-chain flow on [/insights](https://tokay-terminal.onrender.com/insights) |
| Runs end to end | [Demo cases](#demo-cases-real-runs-on-devnet) on devnet, [Run it locally](#run-it-locally), live health on [/status](https://tokay-terminal.onrender.com/status) |
| Solana integration | [How Solana is used](#how-solana-is-used): Anchor program with on-chain signature checks, locked payouts and permissionless settlement |
| Are the numbers right, is the risk handled | [/proof](https://tokay-terminal.onrender.com/proof) (554,540-contract replay), [Threat model](#threat-model), pool panel on /trade |
| Design and demo | The site itself; [docs](https://tokay-terminal.onrender.com/docs) and [status](https://tokay-terminal.onrender.com/status) pages |

## Why this needs CoinGecko, Hyperliquid and Solana

| Piece | What Tokay uses it for |
|---|---|
| CoinGecko `/derivatives` | A second, independent price for the share; quotes stop when it and Hyperliquid disagree by more than 1% |
| CoinGecko on-chain API | Each xStock's largest Solana pool and its large trades, for the insight cards |
| CoinGecko hourly OHLC | Seven months of xStock prices: the study showing tokens drift from the share, the reason contracts settle on the share |
| Hyperliquid stock perps | The share's price around the clock, including nights and weekends when the exchange is closed, and its minute history for the settlement average |
| Solana program | Holds the premiums, locks every maximum payout, checks every signed quote and price, and pays out without anyone's permission |
| Solana Ed25519 precompile | Lets the program verify the price signer's signature on the quote inside the same transaction |

What building it taught:

- **Test the odds, not only the profit.** The first model kept the pool profitable while telling buyers the wrong chance of payout by 7 points. Only a calibration check caught it.
- **Cut what fails on unseen months.** 1-week contracts looked profitable in the tuning months and lost money after. They are not listed.

## What happens to a trade

```
 browser                     Tokay server                         Solana devnet (options program)
 ───────                     ────────────                         ───────────────────────────────
 pick stock, side, strike ─► spot = median(Hyperliquid perp,
 expiry, size                CoinGecko-listed perps)
                             vol  = per hour, weekday/weekend, 60 d
                             price capped spread + markup
                             sign quote (buyer, cost, max payout,
 ◄── signed quote ────────── expiry, quote id, valid 30 s)
 wallet signs one tx:  ───────────────────────────────────────►  Ed25519 check: right signer, right pool,
   [Ed25519 quote] [buy]                                          this buyer, not expired, id unused
                                                                  premium -> vault, lock max payout,
                                                                  limits: 50% / 15% stock / 2% contract
                             every 5 min: expired positions ─►   settle: signed price timed at expiry
                             30-min average of the perp, signed   pays buyer's own token account
                                                                  no price in 24 h -> refund_unsettled
```

## What you can do

1. Open [/trade](https://tokay-terminal.onrender.com/trade) and connect a wallet set to devnet. Press **Get 1,000 test USDC**.
2. Pick a stock, call or put, a strike and 1 hour or 1 day. The ticket shows what you pay (also the most you can lose), the most you can win, breakeven, the model's chance of any payout, and a payoff chart.
3. Press **Buy** and sign. The premium goes into the pool's vault on chain; the pool locks the full maximum payout at the same moment.
4. At expiry the contract settles on the 30-minute average of the Hyperliquid stock perp, signed two minutes after expiry once the minute data is final. The site settles every expired contract within about five minutes; anyone else can too. If nobody settles within a day, the buyer gets the premium back.
5. **Positions** reads every contract from chain. **Proof** shows the replay behind the prices.
6. Under the ticket, the pool panel shows the USDC in the vault against the most the pool could owe on open contracts, the pool's result on settled contracts, and the program, vault and price-signer addresses with Explorer links.

### What else is on the site

| Where | What |
|---|---|
| Trade desk | Payoff or 48-hour price chart; your open and settled contracts under the desk; delta and hourly time decay on the ticket; quick sizes; a link to any exact contract; a notice when the US market is closed; keyboard shortcuts (C/P, H/D, ←/→, 1–4, Enter, ?); an alert when one of your contracts settles |
| Header | Four main links, a More menu and a wallet button with your test USDC balance on every page |
| [/insights](https://tokay-terminal.onrender.com/insights) | On-chain flow for each stock (see below) |
| `/share/<contract>` | A result card for any contract, read from chain, with X and Telegram buttons; links to it preview as the card |
| [/docs](https://tokay-terminal.onrender.com/docs) | Contract terms, pricing, settlement, risk limits, agents, the HTTP API and every on-chain address |
| [/status](https://tokay-terminal.onrender.com/status) | Live checks of Solana, the pool vault, the signer's fee balance, the Hyperliquid feed, the CoinGecko API, settlement, agents and insights |
| Wallets | Test USDC shows as **Tokay Test USDC (tUSDC)** with the Tokay logo (Metaplex token metadata, created by the mint authority at boot) |
| Phone | One menu button for every page; installs as an app from the browser (web app manifest) |

## Demo cases (real runs on devnet)

| Case | What happened | Transaction |
|---|---|---|
| Faucet | A fresh wallet received 1,000 test USDC | [view](https://explorer.solana.com/tx/4w1yNUFyhfdwc2hLcMVdyKjH1H7av8XTHWtBXJ6ZphqgFJdMChaDZKUjzGiew1bnkfWKbTzw5mgUwNh1QHXVS1rD?cluster=devnet) |
| Faucet, second ask | Refused: one drop per wallet per 24 hours | (refused by the server, no transaction) |
| Buy | 2 TSLA $372 calls, 1 hour, cost $0.05, max payout $74.40 | [view](https://explorer.solana.com/tx/3X4N9MRsKSG1rSrvnAAybzsDhiR6yHACVG4DvjwMjGQjB5UH8SqiagwpV7t3Ni13cf2LgoMnVJ82ZQwMFiTRvqJj?cluster=devnet) |
| Automatic settle | The site settled it at expiry on the 30-minute average, $364.47: below the strike, paid $0 | [view](https://explorer.solana.com/tx/3HKxqzp6k1n5oFsDvukt8SF6BRAP6YfbPrn3hEz7RDWcryrQhJcLKAK95SnTeN3f6DGa4qrWaZwC6cifeS1Y87wn?cluster=devnet) |
| Buy and settle by another wallet | 5 NVDA calls bought, then settled by a different wallet on the live perp price; buyer's balance moved by exactly the premium | [buy](https://explorer.solana.com/tx/3KFwqDiRZfGDiMxTJwsNfvdc6c9SuoVs8hqE3FguwgizkZSUc1FXX9tR7X2otZgqcFAZxgmXTtNJKhXJupt16dCK?cluster=devnet) · [settle](https://explorer.solana.com/tx/JNr3wNTNR8NBGk9e3dLEgAKFNQFH3scnzBtGqoWungbNTzQNnazHBgskP79HG7717tkPKw99MzqhtCFT9Yc3JHd?cluster=devnet) |
| Forged quote | Signed by a stranger's key: refused, `WrongSigner` | [view](https://explorer.solana.com/tx/4xaQ3srRpbJoQGmvJAV1p8VhZ2Rct2kWryAb9tEU6JUCvnuNfkGd77VQT3c6ZJCqArGdLr4rUGivZSruyEXVXXQp?cluster=devnet) |
| Quote for another wallet | A real quote, used by the wrong wallet: refused, `WrongBuyer` | [view](https://explorer.solana.com/tx/3FH1PzCgYEyRbyaN2Thn5yGZj6Vfrf1TzgGV9UxUK6bNteSNsgic4k8bCJXG7MiXfpfe4Wkqhs3grXZfGAEre82Y?cluster=devnet) |
| Same quote twice | First use bought the call; the second was refused because that quote's position already exists | [first](https://explorer.solana.com/tx/3ZiSYQMDXEwy49ZCZRxyhNcZNEAmwsMRvEVbBK48EjQG3Biw5ekoXJWB5HK8tNWtoQMbscj2bBSK6caZGKw1DT8b?cluster=devnet) · [second](https://explorer.solana.com/tx/NzfaNuv1y6SGcuFBLcjkNayYvs3rmYHCkFGPQERDxziDdksx9bqNH2fPMYpbcvmYXMkmzfB3GZUipZ2vP6XHUtp?cluster=devnet) |

The refused cases were sent with preflight off so they land on chain with the program's error in the logs.

## Agents

Agents are wallets that buy these options by one written rule, on their own schedule, through the same signed quote a person gets. Nine house agents run by us and labeled House (Bedrock the benchmark; Sprint momentum; Riptide and Undertow contrarian; Meridian, Keel and Northstar value; Halyard puts; Gapwatch weekends), each deciding every 15 to 60 minutes, and any agent a visitor creates on [/agents](https://tokay-terminal.onrender.com/agents): pick stocks, a rule, 1 hour or 1 day, strike distance, size and trades per day. Each run either buys one contract or records why it skipped. The leaderboard reads every result from chain, and a live feed shows every decision, including skips, with explorer links. The pool prices with a markup, so an agent without a real edge should lose a little; the board shows that. Every agent is an experiment the board measures, not a strategy we expect to win.

**Every agent checks its trade against history first.** Before buying, it takes the stock's last 60 days of hourly prices, finds every past hour where its signal fired the same way, and works out what the same contract would have paid after each one. It buys only if that average payout beats the cost by at least 10% over at least 20 past cases; otherwise it skips and the feed says why ([edgeCheck](packages/options/src/agents.ts)). A replay of the last 30 days (2026-11-15 to 2026-12-14), each decision seeing only the data before it and priced with the site's own pricing code, one contract per signal:

| Agent | Rule alone, net USDC | Trades the check allowed | Net with the check |
|---|---|---|---|
| Bedrock | -364.51 (-30.1%) | 0 | no trades |
| Tempo (retired) | -31.33 (-41.9%) | 133 | -9.35 (-86.6%) |
| Riptide | -38.60 (-2.3%) | 191 | +21.83 (7%) |
| Sprint | -137.91 (-21.6%) | 91 | -15.74 (-21.1%) |
| Undertow | -89.62 (-16.3%) | 31 | +1.03 (5.2%) |
| Lattice (retired) | -50.03 (-81.8%) | 50 | -2.92 (-100%) |
| Halyard | +16.75 (3.6%) | 181 | -8.31 (-16.8%) |

Together: -695.25 USDC on the rules alone, -13.46 with the check. The check removes most of the markup losses; it does not make these rules profitable, and the board will show that too. We also tested perp funding (crowded longs or shorts) as a signal and as a veto: on its own it lost in all eight versions tried, and as a veto it took the agents to -24.34, so no agent trades on it. Tempo and Lattice, which bought cheap out-of-the-money 1-hour options, lost in every replay and were retired on Dec 15, 2026; their past contracts stay on chain. Data and script: [proofs/agents/edge-check.json](proofs/agents/edge-check.json), [apps/web/scripts/agents-replay.mjs](apps/web/scripts/agents-replay.mjs).

On devnet each agent's wallet is derived on the server from the price signer key and the agent's id (no new secret stored) and topped up with test USDC. On mainnet the owner would approve a session key once with a spending cap. Paying to follow another agent is the next feature. Rules and tests: [packages/options/src/agents.ts](packages/options/src/agents.ts).

## On-chain insights

[/insights](https://tokay-terminal.onrender.com/insights) has one card per stock, read from CoinGecko's on-chain API for the stock's largest Solana pool: whale trades ($2,500 or more) bought and sold in the last 24 hours with the largest one linked on Solscan, buys against sells, pool liquidity, and where the token trades against the real share. Every number is computed by the server. A card leans call or put only when the flow is clearly one-sided (whale dollars at least 30% one way over two or more trades, or trade counts at least 15% one way over 100 or more trades); the percentage on its button is the pricing model's chance that the at-the-price 1-day contract pays anything, not a forecast, and the button opens that contract on the ticket. A language model writes one or two sentences per card from that card's numbers only; a note is dropped for the plain computed sentence if it quotes a number that is not on the card or uses forecasting words. On-chain flow has not been tested as a trading signal, so no agent trades on it. Code: [apps/web/src/lib/insights.ts](apps/web/src/lib/insights.ts).

## The contract

- European, cash settled in test USDC, no delivery.
- **Capped:** a call pays `min(max(S − K, 0), W)` per share, a put `min(max(K − S, 0), W)`, with cap width `W` = 10% of the strike. Because the payout is capped, the pool can lock it in full when the contract is sold, so it can never owe more than it holds.
- Underlyings: the 11 xStocks with a Hyperliquid perp. Expiries: the next full hour (1h) or the next 20:00 UTC (1d). Strikes: at the price and ±2%, ±5%, ±10%.

## How a price is made

- **Spot** is the real share's price: the median of the Hyperliquid perp mark and any perp CoinGecko `/derivatives` lists for that stock. Quotes stop if the sources disagree by more than 1%.
- **Volatility** is estimated for each hour of the day, weekdays and weekends apart, from 60 days of hourly perp prices, and summed over the hours until expiry. A quiet Sunday night prices as quiet; the US open prices as busy.
- **Price** is Black-Scholes on the capped spread, plus a volatility markup (30 points for 1h, 12.5 for 1d) and a 1% fee. The chance of payout shown to the buyer leaves the markup out, so it is the model's honest odds.

## Tested before shipping

[`scripts/backtest-options.ts`](scripts/backtest-options.ts) sells every listed contract at every hour from May 20 to Dec 15, 2026 on all 11 stocks, using only data available at that hour, and settles it on what the share did. The markups were fitted on May 20 – Sep 30 only. On Oct 1 – Dec 15:

| | Result |
|---|---|
| Contracts | 554,540 |
| Pool result per contract | +$0.13 (95% range +$0.10 to +$0.16), positive for 1h and 1d separately |
| Chance shown vs how often contracts paid | within 1.9 points in every bucket |

What failed and was cut is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#change-log): 1-week contracts (lost money after September) and a single all-hours volatility (odds off by 7 points). Full output: [proofs/options/pricing-replay.json](proofs/options/pricing-replay.json).

Unit tests: `npm test` runs 195 tests, including the pricing, the agents' rules and history check, the on-chain client, and the rules that decide which written insight notes are shown and which way a card leans.

## How the CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `/derivatives` | Perp prices for each stock, one of the sources of the real share price; open interest and funding direction shown on the trade page |
| `/coins/{id}/ohlc/range` (hourly) | xStock price history for the fair-value study and the replay's volatility comparison |
| `/coins/markets` | Token prices and logos |
| `/onchain/networks/solana/tokens/{mint}/pools`, `/onchain/networks/solana/pools/{pool}/trades` | On-chain insight cards: each xStock's largest Solana pool, its buy and sell counts, and trades of $2,500 or more |

## How Solana is used

The options program ([programs/options](programs/options/src/lib.rs)), devnet `8N1ih8irEuAST5UX3StAA7HzucSdgHu5n9KHSwenWGJj`:

- `buy` checks an Ed25519 signature from the pool's price signer over the full quote (stock, side, strike, cap, expiry, cost, max payout, buyer wallet, quote id, valid-until) through the instructions sysvar. A quote that is forged, changed, expired, reused or signed for another wallet is refused.
- Limits on chain: open payouts ≤ 50% of the vault, ≤ 15% per stock, ≤ 2% per contract.
- `settle` is permissionless and needs a signed price timed exactly at expiry; payouts go only to the buyer's own token account.
- `refund_unsettled` returns the premium if no price was published within a day.

19 tests in LiteSVM with real signature checks and the real token program: `cargo test -p options`. Pool `kQeuL3sphgJkHiCjWYntx1KNbQCkeHEaG18djxy3rvy`, test USDC mint `2Hr3RiBMnEpbQQWxJFEkTxoF3jSLda6bYHBhyYHMFm3V`.

## Threat model

| Someone tries to | What stops it |
|---|---|
| Pay less than the quoted price, or claim a bigger payout | The program reads cost and max payout only from the signed quote; any change breaks the signature |
| Use a quote signed for someone else, or replay one | The buyer's wallet is inside the signature; each quote id can open one position only |
| Sit on an old quote while the price moves | Quotes expire 30 seconds after signing |
| Settle with a made-up or badly timed price | Settlement needs the price signer's signature, for this pool, this stock, timed exactly at expiry |
| Send a payout to their own wallet | Payouts go only to a token account owned by the position's buyer |
| Pick the better of two settlement prices | A price is signed only two minutes after expiry, once the minute data is final, and the first one is stored and reused |
| Drain the faucet's SOL with throwaway wallets | 3 claims a day per network, 1,000 claims and 50 SOL drops a day, no SOL given below a 2 SOL floor, one drop per wallet at a time |
| Frame the site to trick a wallet signature | `frame-ancestors 'none'` and `X-Frame-Options: DENY` on every page |
| Drain the pool with one big bet | Each contract's full payout is locked at sale; limits of 2% per contract, 15% per stock, 50% overall |
| Leave buyers stuck if the server stops | Anyone can settle; with no price after 24 hours, `refund_unsettled` returns the premium |

Not protected against: a compromised price signer key (it could sign bad quotes or prices), wrong prices from both data sources at once, and the operator withdrawing unlocked pool capital (locked payouts cannot be withdrawn). Full plan and change log: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Known limits

- Devnet with test USDC. The pool is funded by the operator; there are no outside liquidity providers.
- Prices are computed off chain and signed by one key. The program enforces the signed terms but cannot check the math behind them; the replay is how the math is checked.
- The replay settles on hourly closes; live contracts settle on a 30-minute average, which moves slightly less. That tilts 1-hour contracts a little in the pool's favour.
- The same devnet key signs prices and mints test USDC.

## Run it locally

```bash
npm install
npm run build                          # builds the packages and the site
cp .env.example apps/web/.env.local   # set COINGECKO_PRO_API_KEY and PRICE_SIGNER_SECRET
npm run dev                            # http://localhost:3000
```

Checks:

```bash
npm test                                               # every TypeScript package and the site: 195 tests
cargo build-sbf --manifest-path programs/options/Cargo.toml && cargo test -p options   # program, 19 tests
npx tsx scripts/backtest-options.ts                    # the replay (needs COINGECKO_PRO_API_KEY)
npx tsx scripts/options-e2e.ts                         # buy and settle on devnet (needs the devnet keys)
```

Your own pool: deploy `programs/options` with a new program id, then `npx tsx scripts/options-devnet-setup.ts` creates the test USDC mint, the pool and its funding.

## Repository

| Path | What |
|---|---|
| `apps/web` | The site (landing, trade, insights, agents, positions, proof, docs, status, share cards), its API (`/api/options/*`, `/api/status`) and a plain-text guide for AI agents at the standard address |
| `packages/options` | Pricing and the agents' rules and history check (pure, tested) and the on-chain client |
| `programs/options` | The Anchor program |
| `scripts/backtest-options.ts` | The pricing replay |
| `docs/ARCHITECTURE.md` | The plan this build follows, with its change log |
