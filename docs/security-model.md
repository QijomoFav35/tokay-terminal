# SKIM Protocol — Security Model

> **Status:** Subject to internal reviews, deterministic unit tests, and live Solana mainnet simulations. SKIM has **not** undergone a third-party smart contract audit.

## 1. Non-Custodial, Unsigned-Only Architecture
- SKIM never holds user funds, private keys, or seed phrases across its Web app, Streamable HTTP MCP (`/api/mcp`), stdio MCP server, or Solana Seeker mobile client.
- Every execution endpoint (`POST /api/v1/skim/compose`, MCP `compose_atomic_skim_tx`) returns an **unsigned** Solana v0 `VersionedTransaction` that must be reviewed and signed by the user's own wallet (Phantom, Solflare, Backpack, Solana Mobile Wallet Adapter / Seed Vault) or external agent signer.

## 2. Exact Input Amounts (Zero Unlimited Approvals)
- SKIM never requests unlimited SPL token delegate approvals.
- Every composed swap encodes the exact atomic `inputAmountAtomic` specified by the user or green-bag skim plan.

## 3. Explicit Program Allowlist (`packages/core/src/tx-guard.ts`)
Before any `VersionedTransaction` is serialized and returned to a client, `inspectTransactionInstructions()` verifies that **every instruction's `programId`** belongs to an explicit allowlist of audited Solana mainnet system, Token-2022, Jupiter Aggregator, major AMM, Ed25519 precompile, and SPL Memo v2 programs. Any transaction referencing an unapproved program ID is rejected with `TX_GUARD_BLOCKED`.

## 4. On-Chain Cryptographic Oracle Guard (`Ed25519Program`)
- Every 24/7 Perp Fair-Value quote is hashed (`SHA-256`) and signed with Ed25519 (`packages/core/src/attestation.ts`) with a 60-second expiration timestamp (`exp`).
- If off-hours DEX dislocation exceeds `maxAllowedSpreadBps` (250 bps), the Fair-Value Guard returns `BLOCKED` and refuses to compose a blind fill.
- Valid composed transactions embed a native Solana **`Ed25519Program.createInstructionWithPublicKey`** precompile verification instruction so the Solana validator runtime itself rejects any tampered attestation atomically.

## 5. Buffered Compute Units & Multi-RPC Resilience
- **Compute Unit Policy (`computeBufferedCuLimit`):** Transactions are first probe-simulated at `1,400,000` CU, then rebuilt with `max(250_000, ceil(unitsConsumed * 1.35))` (never below `estimate * 1.2`) to prevent out-of-compute failures on Token-2022 `TransferHook` routes.
- **RPC Fallback (`packages/core/src/rpc.ts`):** All Solana RPC operations iterate an ordered fallback chain and log failed hops with secrets stripped.

## 6. Secret Isolation & API Key Protection
- `COINGECKO_PRO_API_KEY` is strictly server-side (never `NEXT_PUBLIC_`, never bundled into the Seeker Android APK, and `.env.local` is strictly gitignored).
- All user-facing errors and server logs pass through `stripSecrets()` (`packages/core/src/safe-error.ts`) to strip CoinGecko keys, Bearer tokens, and RPC URLs with embedded API keys.
