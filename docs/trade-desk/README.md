# Tokay trade desk
## Design review · QijomoFav35

Open [the interactive preview](./index.html) directly in a browser. It is self-contained. The review baseline is `2dc5e0f43aa8f109116f50447dbdb3bbf8642027`. Compare with current main before implementing. Keep existing research, API access controls, payments, venue checks and Solana receipts intact.

## Product decision

Help a trader answer one question before placing an order. Does this setup still fit my loss budget at my size, after costs? The default view places the chart, risk decision and next action on one screen. Visitors can explore without signing in or connecting a wallet.

## What to review

1. Start on NVDAx with a $100 risk budget. At $500 the example passes with estimated downside of $11.22 and upside of $18.70. At $2,500 the ratio falls to 1.45×. At $10,000 the ratio falls to 0.87× and estimated downside reaches $316.90.
2. Switch the scenario to Weekend or No swap route. The action should explain why the plan is blocked. Restore Regular session and $500.
3. Review and save the paper plan. Inspect the snapshot in Track record. Reload the page to check local persistence where supported.
4. Open the example replays. Scrub to the last event for a target hit, stop hit and unfilled expiry. Arena reuses the same replay interaction.

## Layout and interaction

- Use Inter, white panels, a pale gray-green background, thin neutral borders, tabular figures and emerald primary actions. Every status needs a text label. Red and green supplement the text.
- Desktop uses a watchlist, flexible central chart and trade check panel. Keep order controls visible while switching assets. On tablets use a horizontal watchlist. On phones stack the chart, risk controls and evidence in that order.
- Trade desk includes stock and crypto filters, search, favorites, six timeframes, candle and line views, price overlays and chart expansion. Preserve the selected size and budget across markets.
- Markets applies the same risk settings to all rows. Review opens the selected instrument. Track record separates user snapshots from example outcomes. Arena shows strategy comparisons.
- The preview uses simulated long spot setups, synthetic candles and illustrative costs. Saved targets do not send notifications. No real quotes, trades, wallet connection, settlement or blockchain writes occur. The simulation badge stays visible until production data is connected.

## Decision contract

Use one final eligibility state across the list, detail view, API and action button. Keep direction separate. Block confirmation on invalid input. Show Unavailable for missing required data or an unsupported venue, Wait for stale references or unfulfilled triggers, Skip for a failed budget or reward check, and Ready only after all required checks pass. A bearish signal needs a verified short-capable instrument before a short action can be offered.

For this demo the stop is 2% below the reference and the target is 4% above. The one-way cost fraction equals (0.001 + 0.0000005 × order dollars) × asset multiplier. NVDAx uses 1. Quantity equals order dollars divided by the cost-adjusted entry. Exit proceeds equal quantity times the chosen exit price times (1 − cost fraction). Compare net target gain divided by estimated stop loss against 1.5 before rounding. The stop is an estimate and gaps can exceed it.

## Production integration after review

1. Map existing research to the chart, including entry zone, trigger, invalidation, stop, targets and expiry. Use timestamped CoinGecko data and visible attribution. Distinguish token price, underlying stock reference and venue quote. Show the source and age of each.
2. Replace the sample cost curve with size-specific route quotes and explicit exit assumptions. Avoid double-counting embedded fees. Invalidate old quotes after size or asset changes. Suppress stale responses and block unsupported actions.
3. Keep paid and private data behind existing authorization. Keep keys server-side. Save paper decisions separately from signed public records. Order execution needs its own user approval.
4. Verify exactly what the chain commitment covers before labeling a setup verified. Distinguish directional expiry scores from entry-triggered trades. Record unfilled expiry, gap fills and ambiguous stop/target order honestly. Link to original receipts and include losses in performance reporting.
5. Test keyboard navigation, narrow screens, invalid amounts, data outages, stale quotes, conditional setups, empty history and replay ordering. Confirm no review fixtures or fabricated performance enter the production leaderboard.

This package is for review only. No deployment or changes to main are included.
