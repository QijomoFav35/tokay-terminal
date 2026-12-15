# Execution guard | Architecture and review guide

**Owner â€” QijomoFav35**

## Boundaries

| Layer | Responsibility |
|---|---|
| Research package, trade-check.ts | Pure position arithmetic, entryLimits, sampleSizes, compareSizes and finalAssessment |
| DeskClient and SizeCurve | Render current evidence and comparison, cancel obsolete requests, reset review on changed inputs |
| Desk quote handler and lib/desk.ts | Validate quote pair and raw amount. Use no taker for observations. Refresh explicitly for resize |
| lib/check.ts | Build one typed evidence bundle. Keep the public paid response separate from order-only inputs |
| lib/swap.ts and ExecutePanel | Check wallet-specific quantities, constrain validity and present the minimum-output scenario before signing |

## Calculation

For a long spot order let D be USDC spent, q displayed tokens, P = D/q, S the stop, T the nearest published target, B the modeled loss budget and r the reward floor. Assume USDC at one USD. For a fresh reference F and observed sell proceeds U, retain fraction k = min(1, U/(q Ã— F)). The direct buy includes route costs. The exit model applies k once.

- Loss = D âˆ’ qkS. Gain = qkT âˆ’ D.
- Compare gain â‰¥ r Ã— loss and loss â‰¤ B using existing scaled units before presentation rounding. Require positive modeled loss.
- At fixed q and k the budget ceiling is kS + B/q. The reward ceiling is k(T + rS)/(1 + r).
- Take the lower of those values, entry-band high and any applicable premium cap. Remaining basis points = 10,000 Ã— (ceiling/P âˆ’ 1). A negative value measures excess. The ceiling is conditional on the other checks passing.

The cap is a price sensitivity at fixed quantity. Spending a different dollar amount requires a new route. The estimate omits unpredictable gaps, future liquidity changes and separate network costs. A perpetual reference can diverge from the underlying stock. Reject ambiguous token units rather than infer an arbitrage.

## State transitions

The desk calls GET /api/v1/desk/{symbol}/quote?size=... for the original size. On explicit comparison, sample 25%, 50%, 75% and 100%, flooring smaller sizes to cents and dropping duplicates or values below one USDC. Use at most three additional requests from the browser. Each successful sample has a buy and same-quantity sell observation. No interpolation or monotonicity assumption.

The highest passing observation is the largest **tested** size. Resize is a separate user action. It never unlocks the original order. A changed market, size or budget discards the comparison. Expired or missing quotes cannot qualify. The baseline automated checks cover a 30-second quote, 600-second price and 1,800-second research window.

A wallet order starts with a server-side assessment. The server verifies the mint, decimals, multiplier, signer, input and transaction binding using the existing order guards. It requests sell proceeds for expected and minimum output, re-evaluates both against the selected setup and rejects missing or failing evidence. The review deadline is bounded by the setup and evidence expiry. Signing remains with the wallet. The relay still requires the issued message and an unexpired request. Provider-reported minimum output is a dependency. This check does not independently decode every swap instruction or guarantee a fill.

## Review

Use Node 22 or later and an isolated checkout. Follow the root setup instructions for any optional data credentials. Keep scheduled writes disabled.

```bash
export DISABLE_SCHEDULER=1
export DATA_DIR="$(mktemp -d)"
npm ci
npm run build
npm test
npm run start
```

Inspect /desk on a supported long. Compare sizes. Change the market while requests are running and confirm stale rows disappear. Refresh a smaller size. Verify that no wallet request occurs on comparison or resize. Test provider outages and expired evidence. Check narrow and wide layouts. No real signing is needed for this review.

The research tests include a synthetic 4,000 USDC request where only 1,000 passes and a 10,000 USDC request with no passing samples, stale and missing samples, budget drift at minimum output, and independent price ceilings. Treat live wallet interoperability, route quotas and real-world adoption as separate release checks. Roll back by reverting the feature commit. No schema migration is required.
