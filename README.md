# AgentRail — Defined-Risk Solana Options & Autonomous Agent Execution Rail

> **[Data by CoinGecko API](https://www.coingecko.com/en/api)** · Built on **Solana** for **Long Tail: A CoinGecko API Hackathon** (Dec 1–15, 2026) · Target Track: **Trading & Financial Markets**

Following the **Solana Foundation’s November 2026 majority acquisition of CoinGecko** — aimed at evolving CoinGecko into an integrated Solana trading and DeFi execution layer — **AgentRail** turns live CoinGecko Analyst market intelligence directly into **cryptographically verified Solana options and autonomous mainnet execution** with **Hyperliquid-style Builder Codes**:

1. **Defined-Risk Solana Options (`Options`):** Trade capped-loss Call & Put spreads on **SOL, BTC, ETH, NVDAx, TSLAx, and GLDx** priced live via **Black-Scholes-Merton** from CoinGecko spot & implied volatility, with interactive SVG payoff curves, Greeks (`Δ`, `Θ`, `POP%`), zero liquidations, native Solana **`Ed25519Program`** verification, and **1-click Jupiter v2 Delta-Hedging**.
2. **Live Autonomous Agent Floor (`Live Floor`):** Continuous server-side deterministic workers (`PARITY-ARB-01`, `LIQ-GUARD-02`, `EXEC-SIM-03`) scanning CoinGecko 24/7 RWA stock-perps & Solana pools, running real Solana mainnet `simulateTransaction` proofs, and enforcing hard risk caps (`maxTradeUsd`, `maxDailyLossUsd` kill switch).
3. **Open Builder-Code Execution Rail (`Builders` & `MCP & A2A`):** External AI agents auto-discover `/.well-known/agent.json` (A2A Agent Card) and 9 Streamable HTTP MCP tools (`POST /api/mcp`), register a **Builder Code** with a shareable **`/agent/[code]`** profile page, and split real on-chain **Jupiter v2 `platformFeeBps`** fees (+ optional Solana `x402` USDC verification).

---

## Screenshots

| Defined-Risk Solana Options & Payoff Curve | Live Autonomous Agent Floor |
| :---: | :---: |
| ![Defined-Risk Solana Options](docs/screenshots/01-options-composer.png) | ![Live Autonomous Agent Floor](docs/screenshots/02-live-agent-floor.png) |

| Expandable Solana + CoinGecko Proof Trace & Builder Rail |
| :---: |
| ![Builder Proof Trace](docs/screenshots/03-builder-proof-trace.png) |

---

## Features & Architecture

| Surface / Layer | What It Does | Key Code |
| :--- | :--- | :--- |
| **Defined-Risk Solana Options Engine** | Black-Scholes-Merton vertical Call/Put spread pricing from live CoinGecko spot/vol (Greeks, breakeven, POP%, SVG payoff), Ed25519 attestation, Solana v0 spread tx composer, and 1-click Jupiter v2 delta-hedging | `packages/core/src/options.ts`, `apps/web/src/app/api/v1/options/*` |
| **Autonomous Policy & Opportunity Scanner** | Scans CoinGecko 24/7 RWA stock-perps vs Solana DEXs + liquid Solana pools; enforces hard kill switch, size cap, liquidity floor, and min net edge after fees | `packages/core/src/harvest-agent.ts` |
| **Solana Builder-Code Fee Engine** | Validates Solana base58 fee wallets, tracks routed volume & protocol/builder fee splits (`15 bps protocol + 0-75 bps builder`) via Jupiter v2 `platformFeeBps` | `packages/core/src/builder-codes.ts`, `apps/web/src/lib/builder-store.ts` |
| **Token-2022 TLV Binary Decoder** | Decodes raw Solana RPC mint bytes to extract live `ScaledUiAmountConfig` split/dividend multipliers (`NVDAx: 1.0028x`, `AAPLx: 1.0038x`) & `TransferFeeConfig` | `packages/core/src/token2022.ts` |
| **24/7 Perp Fair-Value Guard** | Detects DST-aware NYSE/NASDAQ regime, compares CoinGecko 24/7 stock-perp fair value against live Jupiter effective execution price, signs Ed25519 attestation | `packages/core/src/fairvalue.ts` |
| **Atomic v0 `VersionedTransaction` Composer** | Probe-simulates at `1,400,000` CU, rebuilds with `1.35x` buffered Compute Units (floor `1.2x`), embeds native Solana `Ed25519Program` verify + Jupiter v2/v1 composable swap + compact SPL Memo v2 receipt, guarded by `txGuard` allowlist | `packages/core/src/tx-composer.ts`, `tx-guard.ts` |
| **Live Autonomous Floor & A2A Discovery** | Continuous server-side workers (`PARITY-ARB-01`, `LIQ-GUARD-02`, `EXEC-SIM-03`) streaming live CoinGecko signals & Solana mainnet simulations; machine-discoverable `/.well-known/agent.json` A2A Agent Card, Streamable HTTP MCP (`POST /api/mcp`), `x402` USDC headers, and `/skills/skim.md` | `apps/web/src/components/LiveAgentFloor.tsx`, `apps/web/src/app/api/v1/floor/route.ts`, `apps/web/src/app/.well-known/agent.json/route.ts` |

---

## How Coingecko API is used

All CoinGecko requests execute strictly server-side using `x-cg-pro-api-key` (never exposed to clients or committed to Git) with TTL caching and endpoint provenance citations returned in every response:

| Capability | CoinGecko Analyst API Endpoint |
| :--- | :--- |
| 24/7 Stock-Perp Fair Value & OI | `GET /api/v3/derivatives/underlyings/list?underlying_type=rwa`, `GET /api/v3/derivatives/underlyings?rwa_ids=...` |
| RWA Markets & Historical Charts | `GET /api/v3/rwas/markets`, `GET /api/v3/rwas/{id}/market_chart` |
| Live Solana Pool Dislocation Scanner | `GET /api/v3/onchain/networks/solana/trending_pools`, `GET /api/v3/onchain/networks/solana/new_pools` |
| Pool Liquidity & OHLCV (Wick filtering) | `GET /api/v3/onchain/networks/solana/tokens/{address}/pools` & `.../ohlcv/hour` |
| Solana Wallet Holdings, Trades & PnL | `GET /api/v3/onchain/wallets/{address}/balances?networks=solana`, `.../trades`, `.../pnl?networks=solana` |
| Tokenized Equity Screener (Dec 11) | `GET /api/v3/coins/megafilter?vs_currency=usd` |

---

## How Solana is used

1. **Dedicated Local Non-Custodial Agent Keypair:** Generated locally in the browser (`useAgentKeypair.ts`) — never transmitted to any server. Defaults to **Mainnet Sim Mode (`$0` at risk)** and switches to autonomous mainnet signing only when funded and explicitly enabled.
2. **Live Token-2022 On-Chain State Decoding:** Reads raw Solana mainnet RPC account bytes (`getAccountInfo`) across an ordered multi-RPC fallback chain (`packages/core/src/rpc.ts`) to decode `ScaledUiAmountConfig` (Type 25) corporate-action multipliers on Backed `xStocks` mints.
3. **Native `Ed25519Program` Validator Verification:** Embeds `Ed25519Program.createInstructionWithPublicKey` inside every composed `VersionedTransaction` so the Solana runtime cryptographically verifies the signed CoinGecko Fair-Value Attestation (`SKIM_FV1:<sha256>`) atomically with the swap.
4. **Composable Jupiter v2/v1 + Address Lookup Tables + Buffered CU + Fee Routing:** Probe-simulates at `1,400,000` CU, rebuilds with `1.35x` buffered Compute Units (floor `1.2x`), verifies all program IDs through `txGuard`, fits strictly inside Solana's 1,232-byte packet limit (`maxAccounts=28`), embeds `platformFeeBps`, and appends a compact SPL Memo v2 receipt.

### Verified Solana Mainnet RWA Mints Used

| Asset | Mint Address | Token Program | Solscan |
| :--- | :--- | :--- | :--- |
| **GLDx** (SPDR Gold ETF xStock) | `Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re` | Token-2022 | [View](https://solscan.io/token/Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re) |
| **NVDAx** (NVIDIA xStock) | `Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` | Token-2022 | [View](https://solscan.io/token/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh) |
| **TSLAx** (Tesla xStock) | `XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB` | Token-2022 | [View](https://solscan.io/token/XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB) |
| **AAPLx** (Apple xStock) | `XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp` | Token-2022 | [View](https://solscan.io/token/XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp) |
| **XAUt0** (Tether Gold) | `AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P` | SPL Token | [View](https://solscan.io/token/AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P) |
| **GOLD** (ORO Physical Gold) | `GoLDppdjB1vDTPSGxyMJFqdnj134yH6Prg9eqsGDiw6A` | SPL Token | [View](https://solscan.io/token/GoLDppdjB1vDTPSGxyMJFqdnj134yH6Prg9eqsGDiw6A) |

---

## Setup, Verification & Simulation Commands

```bash
# 1. Install workspace dependencies
npm install

# 2. Configure local environment (gitignored - NEVER commit real keys)
cp .env.example apps/web/.env.local
# Add COINGECKO_PRO_API_KEY in apps/web/.env.local

# 3. Run unit tests (Token-2022 TLV, Ed25519, FIFO/wick filter, txGuard, buffered CU, safeError, policy gate, builder codes)
npm test

# 4. Run live Solana mainnet mint & CoinGecko route verification (PASS/FAIL)
npm run check:routes

# 5. Run live Solana mainnet atomic tx compose & simulateTransaction check (PASS/FAIL)
npm run sim:mainnet

# 6. Production build across all workspaces
npm run build

# 7. Start local server
npm run dev
```

---

## Safety & Known Limits
- **Security model:** See [docs/security-model.md](docs/security-model.md). Subject to internal reviews, unit tests, and live mainnet simulations (no third-party audit). Strictly non-custodial; zero unlimited approvals; explicit `txGuard` program allowlist; hard daily loss kill switch.
- **Honest data policy:** Zero fake volume, zero fabricated APYs, zero seeded builder fees. All ledger metrics start at `0` and increment strictly from verified executions/simulations.
- **Known limits:**
  - Live autonomous execution requires funding the local Agent Wallet with small USDC + SOL for gas/ATAs.
  - Persisted cross-deploy Builder Codes and execution logs require `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` (falls back cleanly to in-memory storage locally).

---

*Built from scratch starting Dec 10, 2026 for Long Tail: A CoinGecko API Hackathon on Solana. Data by CoinGecko API.*
