# Tokay Options: architecture plan

This is the plan the build follows. Any change to it is written here first, with the reason.

## The product in one line

Options on NVDA, TSLA and the other xStocks, 24/7 on Solana devnet. The most a buyer can lose is the premium they pay. Every contract settles on the price of the real share, taken from the perps that track it, never on the xStock token, because the token drifts (measured: bought more than 0.5% above fair value, it did 0.90% worse within a day, and the gap closed 88% of the time).

## What a judge does, start to finish

1. Opens the site. No sign-in. The trade ticket is the home page.
2. Connects a Solana wallet on devnet and presses "Get test USDC": 1,000 test USDC and a little devnet SOL arrive.
3. Picks a stock, call or put, a strike and an expiry (1 hour or 1 day). Sees price, most they can lose, most they can win, breakeven and a payoff chart.
4. Presses Buy and signs. The premium moves into the pool vault; a position account records the contract.
5. At expiry anyone can settle it. The program checks a signed settlement price and pays the buyer from the vault.
6. Portfolio shows open and settled positions, each linked to its devnet transaction. Proof shows how the prices were tested.

## Contract design

- **European, cash settled in test USDC, no delivery.**
- **Every contract is a capped spread, not a naked option.** A call pays `min(max(S - K, 0), W)`; a put pays `min(max(K - S, 0), W)`, where `W` is the cap width (default 10% of strike). Reason: the pool locks the full maximum payout when the contract opens, so the pool can never owe more than it holds. Both sides have defined risk. The ticket says "capped call" and shows the cap.
- **Underlyings:** the 11 xStocks with a Hyperliquid perp. The 3 without one are not listed, because there is no real-share price to settle on.
- **Expiries:** 1h and 1d, on fixed grid times (top of the hour, 20:00 UTC daily) so contracts share settlement prices. 1-week contracts were tested and cut (see the change log).
- **Strikes:** a grid around fair value (±2%, ±5%, ±10%, at the money), rounded.
- **Settlement price:** time-weighted average of fair value over the 30 minutes before expiry. Fair value = median of the Hyperliquid perp mark and any CoinGecko-listed perp, as today.

## System layout

```
apps/web (Next.js on Render)
  /              trade ticket + payoff chart
  /portfolio     positions from chain
  /proof         pricing test, settlement record, fair-value study
  /api/quote     signed quote (price + terms), valid 30 s
  /api/faucet    test USDC + devnet SOL, rate limited per wallet
  /api/settle    signed settlement price for an expired grid time
  cron           settles expired positions every 5 min (anyone may also settle)

packages/options   pricing (pure functions, fully tested)
packages/research  fair value, history loaders (existing)

programs/options   Anchor program on devnet
```

### Pricing (packages/options)

- Black-Scholes value of the spread: `V(K) - V(K+W)` for calls, `P(K) - P(K-W)` for puts, rates at zero.
- Volatility: hour-of-week volatility. The variance of hourly returns is estimated separately for each hour of the day, on weekdays and on weekends, over the prior 60 days of the perp that settles the contract. The forecast to expiry adds up the variance of each hour until expiry, so a quiet Sunday night is priced as quiet and the US open as busy. A markup per expiry is the pool's edge: +30 vol points for 1h, +12.5 for 1d, fitted on training months only.
- Odds shown to the buyer use the estimate without the markup, so they are the model's honest odds, not the priced ones.
- Fee: 1% of premium, minimum 0.05 test USDC.
- Spot: live fair value. A quote is refused when fair value is missing, older than 60 s, or the two sources disagree by more than 1%.
- Output: premium, max payout, breakeven, Greeks for display.

### Quotes are signed off chain and enforced on chain

The server signs every quote with the existing price signer key under a new domain tag `TOKAYOQ1`:

| bytes | field |
|---|---|
| 0..8 | `TOKAYOQ1` |
| 8..40 | pool account |
| 40..56 | asset symbol |
| 56 | side (0 call, 1 put) |
| 57..65 | strike, USD × 10^8 |
| 65..73 | cap width, USD × 10^8 |
| 73..81 | expiry, unix s |
| 81..89 | premium, test USDC base units |
| 89..97 | quote valid until, unix s |
| 97..129 | buyer wallet |

The program checks the Ed25519 instruction exactly as `programs/arena/src/price.rs` does today. Settlement prices use the existing `TOKAYPX1` 72-byte message, with price time equal to the expiry.

### Program (programs/options)

Accounts:
- `Pool`: authority, price signer, test USDC mint, vault, locked payout total, per-asset locked totals, limits.
- `Position` (PDA from buyer + nonce): asset, side, strike, cap, expiry, premium, max payout, status, settled payout.

Instructions:
- `init_pool(price_signer, limits)`
- `fund_pool(amount)`: only the authority adds pool capital (no outside LPs in this version).
- `buy(quote)`: verify signed quote, not expired, signed for this buyer; check limits; move premium into the vault; lock max payout; create position.
- `settle(position, signed price)`: permissionless; requires now ≥ expiry and price time == expiry; computes payout; pays buyer; unlocks the rest.
- `expire_unsettled(position)`: if no settlement price was published within 24 h of expiry, refund the premium. The buyer is never stuck.

Limits checked on chain:
- locked payouts ≤ 50% of vault;
- per asset ≤ 15% of vault;
- per position max payout ≤ 2% of vault.

### Faucet

A test USDC mint on devnet with the server holding mint authority (new key in `/root/.tokay/`, set on Render, never in Git). 1,000 test USDC and 0.05 devnet SOL per wallet per 24 h. No cost.

## The test that decides whether we ship the prices

`scripts/backtest-options.ts`, output `proofs/options/pricing-replay.json`:

- Replays May 20 – Dec 15, 2026 hourly for all 11 stocks: at each grid time, price every listed contract with only data available then, settle it on the actual TWAP later.
- Reports pool profit and loss per contract, by asset, side, expiry and moneyness, with a bootstrap 95% interval.
- Reports calibration: predicted chance of finishing in the money vs how often it did.
- **Ship gate:** pool result ≥ 0 overall and in each expiry bucket, and calibration error under 5 points per bucket. If it fails, the markup is set from the training months only and checked on the months after. Numbers are never tuned on the period they are reported on.

## What is removed

The xStock screener as home, the desk, the Jupiter buy and bracket, the Hyperliquid perp shorts panel, the agent API page, the arena pages. Their code is deleted from the web app; Git history keeps it. The research package, fair value and the fair-value study stay.

## Order of work, each step pushed only when its check passes

1. `packages/options` pricing + unit tests (put-call parity on spreads, cap bounds, vol estimator on fixed data).
2. Pricing replay + ship gate. Stop and report if it fails.
3. `programs/options` + Rust tests for buy, settle, refund, every limit, forged and expired quotes, wrong buyer, wrong signer.
4. Deploy to devnet, create test USDC mint, fund pool, script that buys and settles one contract end to end.
5. API routes: quote, faucet, settle, cron.
6. Web: ticket, payoff chart, portfolio, proof. Light theme, one product, mobile checked at 390 px.
7. README rewritten around the product; run-from-README checked on a clean clone.

## Rules that do not change

- Devnet only. No real-money transactions are signed or sent.
- No secrets in Git. Commits under QijomoFav35 only, checked before every push for attribution and secrets. No force pushes.
- No figure on the site that was not produced by code in this repo.

## Change log

**Pricing, after the first replay (Dec 15, 2026).** Results in `proofs/options/pricing-replay.json`; training May 20 – Sep 30, checked Oct 1 – Dec 15.

1. Flat +5 point markup with EWMA volatility on CoinGecko closes failed the gate: the pool lost 0.35 per 1-week contract after September.
2. Markups were then fitted per expiry on training months only (smallest giving a 3% margin with the 95% interval above zero). 1-week contracts still lost after September. Cut from the product.
3. With 1h and 1d only, the pool made money in both periods, but the odds were off by 7 points near the money: the model expected bigger moves than happened. A lower volatility floor and switching to perp closes did not fix it (training error 8.6–8.7 points). Cause: the perp trades 24/7 but stocks barely move at night and on weekends, and one volatility number for every hour overstates quiet hours.
4. Replaced with hour-of-week volatility (above). Training error fell to 3.9 points and the months after to 1.9; the pool made 0.13 per contract after September (95% interval 0.10 to 0.16), positive for both expiries. 1-week was retested on this model: profitable in training, −0.14 after (interval −0.34 to 0.06). Stays cut.
5. Volatility floor removed (0): with hour-of-week estimates a quiet hour should price as quiet.

**Build, after deploy (Dec 15, 2026).**

6. No separate faucet secret on the server: the test USDC mint authority was moved on devnet to the price signer, whose key the server already holds. One devnet key now signs prices and mints test USDC.
7. Settlement price is the 30-minute TWAP of the Hyperliquid perp from 1-minute candles (at least 25 of the 30 minutes present); the CoinGecko-listed perps are used for live spot but have no minute history to average.
8. The proof page states the one known gap between replay and live: hourly-close settlement in the replay, 30-minute average live.

## Agents (added Dec 15, 2026)

Agents are wallets that buy options by written rules, on their own, every hour.

- **House agents** keep the earlier callsigns, each with one rule stated in plain words:
  - Bedrock: one 1-day at-the-price NVDA call a day. The benchmark.
  - Tempo: momentum. If a stock moved more than 0.6% in the last 3 hours, a 1-hour option in that direction, one grid step out.
  - Riptide: contrarian. If a stock moved more than 2.5% in the last 24 hours, a 1-day option against the move, at the price.
  - Meridian: best value. Each hour, the 1-day contract whose price is closest to the model's value without markup.
  - Gapwatch: weekends only. A 1-day option on the stock with the biggest weekend move, in that direction.
- **Anyone can create an agent** from the same rule set: stocks, direction rule (calls, puts, momentum, contrarian), expiry, strike distance, contracts per trade, trades per day. Limits: 100 agents, 5 per visitor per day, 50 contracts and 24 trades a day per agent.
- **Wallets:** each agent's keypair is derived on the server from the price signer key and the agent's id (HMAC-SHA256), so no new secret is stored and a lost config never strands funds. Agents get 1,000 test USDC and 0.02 SOL when they start and when they run low. On mainnet this would be a session key the owner approves once, with a spending cap; on devnet the server holds it.
- **Results** come only from chain: every agent's positions, cost, payouts and net, on a public leaderboard. The pool prices with a markup, so an agent without an edge should lose slightly on average; the board shows that rather than hiding it.
- **Not in this round:** paying for another agent's service (fees and revenue share). Next step.

**Busier agents (Dec 15, 2026).** Six more house agents (Sprint, Undertow, Keel, Lattice, Halyard, Northstar) and a cadence per agent of 15, 20, 30 or 60 minutes instead of hourly for all; house agents may trade up to 96 times a day, visitor agents 24. A live feed (`/api/options/live`, refreshed every 15 seconds) shows running totals, every agent decision including skips, and every contract on chain with explorer links. Cost: each position account takes about 0.0024 devnet SOL of rent from its buyer, roughly 3 to 4 SOL a day at this pace, paid from the price signer's top-ups.
