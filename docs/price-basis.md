# Price units for Solana xStocks

## The problem

xStocks are Token-2022 mints with the **scaled UI amount** extension. A balance has two readings:

- **raw units**: the integer amount the token program and Jupiter's `inAmount`/`outAmount` use, divided by `10^decimals`;
- **UI units**: raw × the mint's multiplier. The multiplier rises with corporate actions such as dividends.

On 14 Dec 2026 the effective multipliers included NVDAx 1.00282, METAx 1.00339 and SPYx 1.00747. A price quoted "per token" means a different amount depending on the unit. The gap (0.28–0.75%) is the same size as the trading costs the desk measures, so a wrong unit would silently distort every loss, gain and R.

## What the desk reads

1. **Mint.** The Solana mint and decimals come from CoinGecko's `detail_platforms.solana` for the token. The mint account comes from Solana mainnet (`getAccountInfo`, `jsonParsed`): program, decimals and `scaledUiAmountConfig`.
2. **Effective multiplier.** `newMultiplier` once `newMultiplierEffectiveTimestamp` has passed, otherwise `multiplier`.
3. **Two quotes.** A Jupiter quote buying the order size in USDC, and one selling exactly the quantity that buy returns. Neither has a `taker`, so neither carries a transaction.

## The decision

Blocked (Unavailable) before any unit question:

- the token is not owned by a token program;
- on-chain decimals differ from CoinGecko's (AMDx: chain 8, CoinGecko 18);
- a multiplier change takes effect within 24 hours of now.

Then the buy and sell prices per UI unit give a geometric **mid**. This removes the spread and fees, which a single price comparison cannot. The mid is compared with the CoinGecko price on both candidate bases (price per raw unit = price per UI unit × multiplier):

- **multiplier = 1**: the bases coincide; the mid must be within 1% of CoinGecko (route sanity);
- **multiplier ≠ 1**: the UI basis is accepted only if all three hold:
  - its mid is within **0.5%** of CoinGecko;
  - it is closer than the raw basis by at least **half** the multiplier's deviation;
  - the buy/sell spread is **narrower** than that deviation (otherwise these quotes cannot tell the units apart).

Anything else is shown as **Unavailable: price basis uncertain**, with both gaps and the spread, and no personal numbers are computed.

## Evidence on 14 Dec 2026 (NVDAx, $500)

| | Value |
|---|---|
| Effective multiplier | 1.0028201 |
| Buy, per UI unit | 127.984 |
| Sell, per UI unit | 127.710 |
| CoinGecko | 127.89 |
| Mid gap, UI basis | −0.034% |
| Mid gap, raw basis | +0.248% |
| Spread | 0.215% (below the 0.282% deviation) |

The UI basis is accepted. As a further, independent observation, the Hyperliquid `xyz:NVDA` oracle (127.77) sat 0.1% below the UI-basis buy price, consistent with the reported 10 bp fee. The desk does not rely on that observation, because one oracle cannot separate fees from units.

## Limits

This is a consistency test, not a guarantee. It establishes that CoinGecko's price and the executable quotes agree on UI units at the moment of the check. When a market's spread widens past its multiplier deviation (thin pre-market books, for example), the desk blocks instead of guessing.
