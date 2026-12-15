# Tokay | Know your risk before you sign

**Product proposal Â· QijomoFav35 Â· Trading & Financial Markets**

## The customer and decision

A Solana trader opens a tokenized equity from the screener, has a dollar loss budget and needs to know whether an order fits. A quoted market price alone cannot answer this. The entry route changes with size. An exit can be expensive, and the token can trade when the underlying market is closed.

Tokay checks the intended purchase, compares smaller orders and explains which constraint binds. The first customer is an active spot buyer. The second is a wallet developer who needs the same decision before opening a signature prompt.

## What ships in this review

1. Preserve the xStock screener and existing desk. Start the check from the selected market.
2. Show a maximum modeled entry for the quoted quantity and remaining room in basis points. Identify the binding constraint.
3. Let the user compare four sizes including the request. Show modeled stop loss, net reward per unit of risk and independent eligibility for each sample.
4. Offer **Resize** only if a quoted smaller sample passes and the original fails the budget or reward requirement. Selecting it triggers another check. The user still reviews any order separately.
5. Recheck the wallet-specific order at expected and minimum output using separate exit evidence. Return a refusal if the original constraints no longer hold.

The reusable primitive is a deterministic evaluation of evidence and constraints. The same calculation serves the desk, server and paid check. CoinGecko supplies price and historical evidence. Solana supplies mint information and transaction context. A routing service supplies size-specific prices. Tokay owns the comparison, loss model, limit calculation and decision.

## A decision a judge can reproduce

Use the [original METAx evidence](https://tokay-terminal.onrender.com/call/8/0) as a historical sensitivity exercise. For the second target of 725.897, stop of 662.778 and archived 0.20% round-trip assumption, the old midpoint of 683.818 gives 1.817R. At the 686.974 reference it falls to 1.468R. The modeled 1.5R ceiling is 686.6523, calculated as (target + 1.5 Ã— stop) / 2.505. This example explains sensitivity to entry. It uses the archived cost convention, excludes fills and does not qualify the first target.

For the current implementation run the deterministic tests described in [the architecture](execution-architecture.md). On a supported live long, compare sizes and review the limiting reason. Where quotes are unavailable, keep the refusal visible. Use the separate educational example to illustrate arithmetic. Never present test fixtures as live markets.

## Evidence of demand

Recruit ten spot traders and two wallet teams for a pilot. Observe whether each trader can identify modeled loss and explain a rejection within one minute. Measure completed comparisons, voluntary size changes, refreshed checks that still pass and seven-day returns. Separate failed routes from rejected economics. Ask wallet teams to reproduce the same decision using one shared input record. These are proposed experiments. No adoption or savings are claimed.

Keep basic checks free. Test demand for paid usage through the existing metered API before adding subscription tiers. Collect usage only with consent. Avoid recording wallet addresses or trade sizes in analytics by default.

## Follow-on work

- **Execution receipts.** Compare user-authorized confirmed fills with timestamped quotes, realized slippage and network costs. Keep hypothetical risk reduction separate from realized returns.
- **Discovery and distribution.** Extend the existing fair-value screener with executable premiums by size. Publish versioned client bindings after the decision schema stabilizes.
- **Portfolio controls.** Add opt-in aggregate exposure, sector overlap and correlated stress scenarios after single-order accuracy is proven.

Ship those stages separately. This review does not change custody, short execution, historical commitments or the production deployment.
