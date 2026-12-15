# Tokay

**Options on NVIDIA, Tesla and nine more stocks, 24/7 on Solana. The most you can lose is what you pay. Every contract settles on the real share price, never on the token.**

Live: https://tokay-terminal.onrender.com (Solana devnet, test USDC; the site hands you 1,000 test USDC)

Tokenized stocks trade around the clock on Solana, and they drift from the share they track. Since May 20, 2026, xStocks bought more than 0.5% above the perp that tracks their share did 0.90% worse than the share over the next day, and the gap shrank 88% of the time ([study](proofs/backtest/fair-value.json)). An option settled on the token would carry that drift into its payout. Tokay settles on the share.

## What you can do

1. Open the site and connect a wallet set to devnet. Press **Get 1,000 test USDC**.
2. Pick a stock, call or put, a strike and 1 hour or 1 day. The ticket shows what you pay (also the most you can lose), the most you can win, breakeven, the model's chance of any payout, and a payoff chart.
3. Press **Buy** and sign. The premium goes into the pool's vault on chain; the pool locks the full maximum payout at the same moment.
4. At expiry the contract settles on the 30-minute average of the real share price. The site settles every expired contract within about five minutes; anyone else can too. If nobody settles within a day, the buyer gets the premium back.
5. **Positions** reads every contract from chain. **How it's tested** shows the replay behind the prices.

## The contract

- European, cash settled in test USDC, no delivery.
- **Capped:** a call pays `min(max(S − K, 0), W)` per share, a put `min(max(K − S, 0), W)`, with cap width `W` = 10% of the strike. Because the payout is capped, the pool can lock it in full when the contract is sold, so it can never owe more than it holds.
- Underlyings: the 11 xStocks with a Hyperliquid perp. Expiries: the next full hour (1h) or the next 20:00 UTC (1d). Strikes: at the price and ±2%, ±5%, ±10%.

## How a price is made

- **Spot** is the real share's price: the median of the Hyperliquid perp mark and any perp CoinGecko `/derivatives` lists for that stock. Quotes stop if the sources disagree by more than 1%.
- **Volatility** is estimated for each hour of the week (weekday or weekend × hour of day) from 60 days of hourly perp prices, and summed over the hours until expiry. A quiet Sunday night prices as quiet; the US open prices as busy.
- **Price** is Black-Scholes on the capped spread, plus a volatility markup (30 points for 1h, 12.5 for 1d) and a 1% fee. The chance of payout shown to the buyer leaves the markup out, so it is the model's honest odds.

## Tested before shipping

[`scripts/backtest-options.ts`](scripts/backtest-options.ts) sells every listed contract at every hour from May 20 to Dec 15, 2026 on all 11 stocks, using only data available at that hour, and settles it on what the share did. The markups were fitted on May 20 – Sep 30 only. On Oct 1 – Dec 15:

| | Result |
|---|---|
| Contracts | 554,540 |
| Pool result per contract | +$0.13 (95% range +$0.10 to +$0.16), positive for 1h and 1d separately |
| Chance shown vs how often contracts paid | within 1.9 points in every bucket |

What failed and was cut is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#change-log): 1-week contracts (lost money after September) and a single all-hours volatility (odds off by 7 points). Full output: [proofs/options/pricing-replay.json](proofs/options/pricing-replay.json).

## How the CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `/derivatives` | Perp prices for each stock, one of the sources of the real share price |
| `/coins/{id}/ohlc/range` (hourly) | xStock price history for the fair-value study and the replay's volatility comparison |
| `/coins/markets` | Token prices and logos |

## How Solana is used

The options program ([programs/options](programs/options/src/lib.rs)), devnet `8N1ih8irEuAST5UX3StAA7HzucSdgHu5n9KHSwenWGJj`:

- `buy` checks an Ed25519 signature from the pool's price signer over the full quote (stock, side, strike, cap, expiry, cost, max payout, buyer wallet, quote id, valid-until) through the instructions sysvar. A quote that is forged, changed, expired, reused or signed for another wallet is refused.
- Limits on chain: open payouts ≤ 50% of the vault, ≤ 15% per stock, ≤ 2% per contract.
- `settle` is permissionless and needs a signed price timed exactly at expiry; payouts go only to the buyer's own token account.
- `refund_unsettled` returns the premium if no price was published within a day.

19 tests in LiteSVM with real signature checks and the real token program: `cargo test -p options`. Pool `kQeuL3sphgJkHiCjWYntx1KNbQCkeHEaG18djxy3rvy`, test USDC mint `2Hr3RiBMnEpbQQWxJFEkTxoF3jSLda6bYHBhyYHMFm3V`.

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
npm run test:options                                   # pricing, 12 tests
cargo build-sbf --manifest-path programs/options/Cargo.toml && cargo test -p options   # program, 19 tests
npx tsx scripts/backtest-options.ts                    # the replay (needs COINGECKO_PRO_API_KEY)
npx tsx scripts/options-e2e.ts                         # buy and settle on devnet (needs the devnet keys)
```

Your own pool: deploy `programs/options` with a new program id, then `npx tsx scripts/options-devnet-setup.ts` creates the test USDC mint, the pool and its funding.

## Repository

| Path | What |
|---|---|
| `apps/web` | The site and its API (`/api/options/*`) |
| `packages/options` | Pricing (pure, tested) and the on-chain client |
| `programs/options` | The Anchor program |
| `scripts/backtest-options.ts` | The pricing replay |
| `docs/ARCHITECTURE.md` | The plan this build follows, with its change log |
