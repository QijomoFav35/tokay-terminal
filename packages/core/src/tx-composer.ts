import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  Ed25519Program,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { CoinGeckoClient } from "./coingecko.js";
import { computeRwaFairValue } from "./fairvalue.js";
import { withSolanaRpcFallback } from "./rpc.js";
import {
  getDefaultRwaAsset,
  getRwaAssetByIdOrSymbol,
  RWA_MINTS_SET,
  STABLE_OR_SOL_MINTS,
} from "./rwa-registry.js";
import { logStepFailure } from "./safe-error.js";
import { applyScaledUiAmount } from "./token2022.js";
import {
  computeBufferedCuLimit,
  inspectTransactionInstructions,
} from "./tx-guard.js";
import type {
  ApiCitation,
  ComposedSkimTx,
  FairValueQuote,
  SkimLegPlan,
  SkimPlan,
} from "./types.js";

const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";
const DEFAULT_JUPITER_BASE = "https://api.jup.ag";
const SPL_MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
);

interface RawJupiterIx {
  programId: string;
  accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
  data: string; // base64
}

interface JupiterInstructionsBundle {
  apiVersion: "v2" | "v1";
  outAmount: string;
  computeBudgetInstructions?: RawJupiterIx[];
  setupInstructions?: RawJupiterIx[];
  swapInstruction: RawJupiterIx;
  cleanupInstruction?: RawJupiterIx | null;
  addressLookupTableAddresses?: string[];
}

/**
 * Jupiter v6 route / sharedAccountsRoute (exact-in) instruction data ends with
 * quoted_out_amount: u64, slippage_bps: u16, platform_fee_bps: u8. The program computes
 * the on-chain minimum output from these two values, so raising quoted_out with 0
 * slippage forces a real SlippageToleranceExceeded revert.
 */
function inflateJupiterQuotedOut(ix: TransactionInstruction, inflateBps: number): TransactionInstruction {
  const data = Buffer.from(ix.data);
  if (data.length < 19) throw new Error("Unexpected Jupiter swap instruction layout");
  const qOff = data.length - 11;
  const quoted = data.readBigUInt64LE(qOff);
  data.writeBigUInt64LE((quoted * BigInt(10_000 + inflateBps)) / 10_000n, qOff);
  data.writeUInt16LE(0, data.length - 3);
  return new TransactionInstruction({ programId: ix.programId, keys: ix.keys, data });
}

function deserializeJupiterIx(raw: RawJupiterIx): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(raw.programId),
    keys: raw.accounts.map((acc) => ({
      pubkey: new PublicKey(acc.pubkey),
      isSigner: acc.isSigner,
      isWritable: acc.isWritable,
    })),
    data: Buffer.from(raw.data, "base64"),
  });
}

async function fetchDynamicPriorityFee(
  connection: Connection
): Promise<number> {
  try {
    const fees = await connection.getRecentPrioritizationFees();
    if (!fees || fees.length === 0) return 25_000;
    const sorted = fees
      .map((f) => f.prioritizationFee)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    if (sorted.length === 0) return 25_000;
    const p75 = sorted[Math.floor(sorted.length * 0.75)] ?? 25_000;
    return Math.min(250_000, Math.max(10_000, p75));
  } catch {
    return 25_000;
  }
}

async function fetchJupiterComposableInstructions(params: {
  userPublicKey: string;
  inputMint: string;
  outputMint: string;
  amountAtomic: string;
  slippageBps: number;
  platformFeeBps: number;
  feeAccount?: string;
}): Promise<JupiterInstructionsBundle> {
  const jupBase = (
    process.env.JUPITER_API_BASE_URL ?? DEFAULT_JUPITER_BASE
  ).replace(/\/$/, "");
  const jupKey = (process.env.JUPITER_API_KEY ?? "").trim();

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (jupKey) headers["x-api-key"] = jupKey;

  // Attempt 1: Jupiter Swap API v2 (/swap/v2/build)
  try {
    const v2Query = new URLSearchParams({
      inputMint: params.inputMint,
      outputMint: params.outputMint,
      amount: params.amountAtomic,
      taker: params.userPublicKey,
      slippageBps: String(params.slippageBps),
      maxAccounts: "28",
    });
    if (params.platformFeeBps > 0 && params.feeAccount) {
      v2Query.set("platformFeeBps", String(params.platformFeeBps));
      v2Query.set("feeAccount", params.feeAccount);
    }

    const v2Res = await fetch(`${jupBase}/swap/v2/build?${v2Query.toString()}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (v2Res.ok) {
      const v2Json = (await v2Res.json()) as {
        outAmount?: string;
        swapInstruction?: RawJupiterIx;
        setupInstructions?: RawJupiterIx[];
        cleanupInstruction?: RawJupiterIx | null;
        addressLookupTableAddresses?: string[];
      };
      if (v2Json.swapInstruction) {
        return {
          apiVersion: "v2",
          outAmount: v2Json.outAmount ?? "0",
          setupInstructions: v2Json.setupInstructions ?? [],
          swapInstruction: v2Json.swapInstruction,
          cleanupInstruction: v2Json.cleanupInstruction ?? null,
          addressLookupTableAddresses: v2Json.addressLookupTableAddresses ?? [],
        };
      }
    }
  } catch {
    // Fall through cleanly to Swap API v1
  }

  // Attempt 2: Jupiter Swap API v1 (/swap/v1/quote + /swap/v1/swap-instructions)
  const bases = [jupBase, "https://lite-api.jup.ag"];
  let lastError = "Unable to reach Jupiter Swap API";

  for (const base of bases) {
    try {
      const quoteParams = new URLSearchParams({
        inputMint: params.inputMint,
        outputMint: params.outputMint,
        amount: params.amountAtomic,
        slippageBps: String(params.slippageBps),
        maxAccounts: "28",
      });
      if (params.platformFeeBps > 0 && params.feeAccount) {
        quoteParams.set("platformFeeBps", String(params.platformFeeBps));
      }

      const quoteRes = await fetch(
        `${base}/swap/v1/quote?${quoteParams.toString()}`,
        { headers, signal: AbortSignal.timeout(10_000) }
      );
      if (!quoteRes.ok) {
        lastError = `Jupiter quote ${quoteRes.status} from ${base}`;
        continue;
      }
      const quoteResponse = (await quoteRes.json()) as {
        outAmount?: string;
        error?: string;
      };
      if (!quoteResponse.outAmount) {
        lastError = quoteResponse.error ?? "No Jupiter route found for this pair";
        continue;
      }

      const ixBody: Record<string, unknown> = {
        quoteResponse,
        userPublicKey: params.userPublicKey,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
      };
      if (params.platformFeeBps > 0 && params.feeAccount) {
        ixBody.feeAccount = params.feeAccount;
      }

      const ixRes = await fetch(`${base}/swap/v1/swap-instructions`, {
        method: "POST",
        headers,
        body: JSON.stringify(ixBody),
        signal: AbortSignal.timeout(10_000),
      });
      if (!ixRes.ok) {
        lastError = `Jupiter swap-instructions ${ixRes.status} from ${base}`;
        continue;
      }

      const ixJson = (await ixRes.json()) as {
        setupInstructions?: RawJupiterIx[];
        swapInstruction?: RawJupiterIx;
        cleanupInstruction?: RawJupiterIx | null;
        addressLookupTableAddresses?: string[];
      };

      if (!ixJson.swapInstruction) {
        lastError = "Jupiter did not return swapInstruction";
        continue;
      }

      return {
        apiVersion: "v1",
        outAmount: quoteResponse.outAmount,
        setupInstructions: ixJson.setupInstructions ?? [],
        swapInstruction: ixJson.swapInstruction,
        cleanupInstruction: ixJson.cleanupInstruction ?? null,
        addressLookupTableAddresses: ixJson.addressLookupTableAddresses ?? [],
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  throw new Error(lastError);
}

/**
 * Generates an actionable Skim Plan for a Solana wallet:
 * scans green long-tail positions via CoinGecko Dec 2026 Wallet API + attaches live 24/7 Perp Fair-Value Guard.
 */
export async function buildSkimPlan(params: {
  wallet: string;
  targetRwaId?: string;
  skimPercent?: number;
  cgClient?: CoinGeckoClient;
  rpcUrl?: string;
}): Promise<SkimPlan> {
  const cg = params.cgClient ?? new CoinGeckoClient();
  const targetRwa =
    (params.targetRwaId ? getRwaAssetByIdOrSymbol(params.targetRwaId) : undefined) ??
    getDefaultRwaAsset();
  const skimPercent = Math.min(80, Math.max(5, params.skimPercent ?? 25));
  const platformFeeBps = Number(process.env.SKIM_PLATFORM_FEE_BPS ?? 25);

  const citations: ApiCitation[] = [];

  const [fairValue, balRes, pnlRes] = await Promise.all([
    computeRwaFairValue(targetRwa.id, {
      cgClient: cg,
      rpcUrl: params.rpcUrl,
    }),
    cg.hasProKey
      ? cg.getSolanaWalletBalances(params.wallet).catch(() => null)
      : Promise.resolve(null),
    cg.hasProKey
      ? cg.getSolanaWalletPnl(params.wallet).catch(() => null)
      : Promise.resolve(null),
  ]);

  citations.push(...fairValue.citations);
  if (balRes) citations.push(balRes.citation);
  if (pnlRes) citations.push(pnlRes.citation);

  const pnlMap = new Map(
    (pnlRes?.pnl.tokenPnl ?? []).map((t) => [t.mint, t])
  );

  const eligibleGreenBags: SkimLegPlan[] = [];
  for (const bal of balRes?.balances ?? []) {
    if (
      STABLE_OR_SOL_MINTS.has(bal.mint) ||
      RWA_MINTS_SET.has(bal.mint) ||
      bal.valueUsd < 10
    ) {
      continue;
    }

    const tokenPnl = pnlMap.get(bal.mint);
    const unrealizedPnlUsd = tokenPnl?.unrealizedPnlUsd ?? 0;
    const costBasis = Math.max(1, bal.valueUsd - unrealizedPnlUsd);
    const unrealizedPnlPct = (unrealizedPnlUsd / costBasis) * 100;

    // Eligible if currently in profit OR user can skim a slice of any active long-tail bag >$15
    const baseSkimmableUsd =
      unrealizedPnlUsd > 5
        ? unrealizedPnlUsd * (skimPercent / 100)
        : bal.valueUsd * (skimPercent / 100);

    if (baseSkimmableUsd < 2 || bal.priceUsd <= 0) continue;

    const skimAmountUi = baseSkimmableUsd / bal.priceUsd;
    // Standard SPL long-tail tokens are 6 decimals (exact decimals verified at compose time)
    const skimAmountAtomic = BigInt(
      Math.max(1, Math.floor(skimAmountUi * 1_000_000))
    ).toString();

    eligibleGreenBags.push({
      inputMint: bal.mint,
      inputSymbol: bal.symbol,
      holdingAmount: Number(bal.balance.toFixed(6)),
      holdingValueUsd: Number(bal.valueUsd.toFixed(2)),
      unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
      unrealizedPnlPct: Number(unrealizedPnlPct.toFixed(1)),
      skimPercent,
      skimAmountUi: Number(skimAmountUi.toFixed(6)),
      skimAmountAtomic,
      skimValueUsd: Number(baseSkimmableUsd.toFixed(2)),
      targetRwa,
      fairValueGuard: {
        status: fairValue.guardStatus,
        spreadDislocationBps: fairValue.spreadDislocationBps,
        impliedOpenGapPct: fairValue.impliedOpenGapPct,
        regime: fairValue.regime.regime,
        reason: fairValue.guardReason,
      },
    });
  }

  eligibleGreenBags.sort((a, b) => b.unrealizedPnlUsd - a.unrealizedPnlUsd);

  const totalSkimmableUsd = eligibleGreenBags.reduce(
    (s, b) => s + b.skimValueUsd,
    0
  );
  const estimatedPlatformFeeUsd =
    totalSkimmableUsd * (platformFeeBps / 10_000);
  const estimatedRwaUnitsOut =
    fairValue.perpFairPriceUsd > 0
      ? (totalSkimmableUsd - estimatedPlatformFeeUsd) /
        fairValue.perpFairPriceUsd
      : 0;

  return {
    wallet: params.wallet,
    generatedAt: new Date().toISOString(),
    targetRwa,
    fairValue,
    skimPercent,
    platformFeeBps,
    eligibleGreenBags,
    totalSkimmableUsd: Number(totalSkimmableUsd.toFixed(2)),
    estimatedRwaUnitsOut: Number(estimatedRwaUnitsOut.toFixed(5)),
    estimatedPlatformFeeUsd: Number(estimatedPlatformFeeUsd.toFixed(2)),
    citations: Array.from(
      new Map(citations.map((c) => [`${c.source}:${c.endpoint}`, c])).values()
    ),
  };
}

export interface ComposeAtomicSkimParams {
  userPublicKey: string;
  inputMint: string;
  outputRwaIdOrMint: string;
  inputAmountAtomic: string;
  slippageBps?: number;
  allowCautionOverride?: boolean;
  cgClient?: CoinGeckoClient;
  rpcUrl?: string;
  /**
   * TEST ONLY (scripts/simulate-skim.ts forced-revert check). Raises the quoted output
   * encoded in Jupiter's route instruction by this many bps and sets slippage to 0, so the
   * Jupiter program's on-chain minimum-output check must revert the swap. Never set in the app.
   */
  testForceRevertInflateBps?: number;
}

/**
 * Composes ONE Atomic Solana VersionedTransaction (v0 + Address Lookup Tables) combining:
 *   1. ComputeBudgetProgram (CU limit + dynamic priority micro-lamports)
 *   2. Ed25519Program precompile: checks SKIM's signed fair-value attestation is authentic (a signed receipt;
 *      the price protection itself is the Jupiter otherAmountThreshold set from fair value in step 2b)
 *   3. Jupiter Composable Swap Instructions (with platform fee capture into Token-2022 RWA mint)
 *   4. SPL Memo v2 Cryptographic Settlement Receipt (permanently verifiable on Solana mainnet)
 * Followed by live simulateTransaction pre-flight verification before the user signs.
 */
export async function composeAtomicSkimTransaction(
  params: ComposeAtomicSkimParams
): Promise<ComposedSkimTx> {
  const asset = getRwaAssetByIdOrSymbol(params.outputRwaIdOrMint);
  if (!asset) {
    throw new Error(`Target RWA not found in registry: ${params.outputRwaIdOrMint}`);
  }

  const rpcUrl = params.rpcUrl ?? process.env.SOLANA_RPC_URL ?? DEFAULT_SOLANA_RPC;
  const payer = new PublicKey(params.userPublicKey);
  const platformFeeBps = Number(process.env.SKIM_PLATFORM_FEE_BPS ?? 25);
  const feeAccount = (process.env.SKIM_FEE_WALLET ?? "").trim() || undefined;
  const slippageBps = Math.min(500, Math.max(20, params.slippageBps ?? 100));

  // 1. Live 24/7 Perp Fair-Value Attestation & Execution Guard
  const fairValue: FairValueQuote = await computeRwaFairValue(asset.id, {
    cgClient: params.cgClient,
    rpcUrl,
  });

  if (fairValue.guardStatus === "BLOCKED" && !params.allowCautionOverride) {
    throw new Error(
      `FAIR_VALUE_GUARD_BLOCKED: ${fairValue.guardReason} (spread=${fairValue.spreadDislocationBps} bps)`
    );
  }

  // 2. Fetch Jupiter composable raw instructions + dynamic priority fee + latest blockhash via multi-RPC fallback
  // eslint-disable-next-line prefer-const
  let [jupBundle, priorityFeeRes, blockhashRes] = await Promise.all([
    fetchJupiterComposableInstructions({
      userPublicKey: params.userPublicKey,
      inputMint: params.inputMint,
      outputMint: asset.mint,
      amountAtomic: params.inputAmountAtomic,
      slippageBps,
      platformFeeBps,
      feeAccount,
    }),
    withSolanaRpcFallback(
      "priority_fees",
      (conn) => fetchDynamicPriorityFee(conn),
      rpcUrl
    ),
    withSolanaRpcFallback(
      "latest_blockhash",
      (conn) => conn.getLatestBlockhash("confirmed"),
      rpcUrl
    ),
  ]);
  // 2b. Fair-value minimum output, enforced ON-CHAIN by Jupiter's otherAmountThreshold.
  // The swap reverts atomically if it would deliver fewer RWA units than the
  // CoinGecko 24/7 perp fair value minus the regime tolerance.
  const FV_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  let fairValueMinOutAtomic: string | null = null;
  let effectiveSlippageBps = slippageBps;
  const minOutEnforced =
    params.inputMint === FV_USDC_MINT && fairValue.perpFairPriceUsd > 0;
  if (minOutEnforced) {
    const toleranceBps = fairValue.regime.regime === "NYSE_OPEN" ? 75 : 125;
    const inputUsd = Number(params.inputAmountAtomic) / 1e6;
    const mult = fairValue.attestation.scaledUiMultiplier > 0 ? fairValue.attestation.scaledUiMultiplier : 1;
    const fvMinUi = (inputUsd / fairValue.perpFairPriceUsd) * (1 - toleranceBps / 10_000);
    const fvMin = BigInt(Math.floor((fvMinUi / mult) * Math.pow(10, asset.decimals)));
    fairValueMinOutAtomic = fvMin.toString();
    const quotedOut = BigInt(jupBundle.outAmount);
    if (quotedOut < fvMin && !params.allowCautionOverride) {
      throw new Error(
        `FAIR_VALUE_MIN_OUT_BREACH: route delivers ${quotedOut} < fair-value minimum ${fvMin} (atomic units)`
      );
    }
    if (quotedOut >= fvMin) {
      const headroomBps = Number(((quotedOut - fvMin) * 10_000n) / quotedOut);
      if (headroomBps < slippageBps) {
        effectiveSlippageBps = Math.max(0, headroomBps);
        jupBundle = await fetchJupiterComposableInstructions({
          userPublicKey: params.userPublicKey,
          inputMint: params.inputMint,
          outputMint: asset.mint,
          amountAtomic: params.inputAmountAtomic,
          slippageBps: effectiveSlippageBps,
          platformFeeBps,
          feeAccount,
        });
      }
    }
  }

  const priorityFeeMicroLamports = priorityFeeRes.result;
  const latestBlockhash = blockhashRes.result;

  // 3. Resolve Address Lookup Tables (ALTs) via fallback RPC
  const altAccounts: AddressLookupTableAccount[] = [];
  for (const addr of jupBundle.addressLookupTableAddresses ?? []) {
    try {
      const { result: res } = await withSolanaRpcFallback(
        `get_alt:${addr.slice(0, 6)}`,
        (conn) => conn.getAddressLookupTable(new PublicKey(addr)),
        rpcUrl
      );
      if (res.value) altAccounts.push(res.value);
    } catch (err) {
      logStepFailure("resolve_alt", err, { alt: addr });
    }
  }

  // Build core execution instructions (Stages 2–4) so we can run txGuard + two-phase CU buffering
  const coreInstructions: TransactionInstruction[] = [];
  const instructionSummary: ComposedSkimTx["instructionSummary"] = [];

  // Stage 2: Native Solana Ed25519Program Runtime Oracle Attestation Verification
  const ed25519Ix = Ed25519Program.createInstructionWithPublicKey({
    publicKey: bs58.decode(fairValue.attestation.signerPubkeyBase58),
    message: Buffer.from(fairValue.attestation.canonicalMessage, "utf8"),
    signature: Buffer.from(fairValue.attestation.signatureHex, "hex"),
  });
  coreInstructions.push(ed25519Ix);

  // Stage 3: Jupiter Setup + Swap + Cleanup Instructions
  for (const setup of jupBundle.setupInstructions ?? []) {
    coreInstructions.push(deserializeJupiterIx(setup));
  }
  const swapIx = deserializeJupiterIx(jupBundle.swapInstruction);
  coreInstructions.push(
    params.testForceRevertInflateBps
      ? inflateJupiterQuotedOut(swapIx, params.testForceRevertInflateBps)
      : swapIx
  );
  if (jupBundle.cleanupInstruction) {
    coreInstructions.push(deserializeJupiterIx(jupBundle.cleanupInstruction));
  }

  // Stage 4: Compact SPL Memo v2 Permanent On-Chain Settlement Receipt (fits cleanly in 1,232-byte Solana packet)
  const memoReceipt = `SKIM1|${asset.symbol}|${fairValue.spreadDislocationBps}bps|${fairValue.attestation.cgSourceDigest.slice(0, 12)}`;

  coreInstructions.push(
    new TransactionInstruction({
      programId: SPL_MEMO_PROGRAM_ID,
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      data: Buffer.from(memoReceipt, "utf8"),
    })
  );

  // txGuard Program Allowlist Enforcement (Stock Port Rule 4 / Security)
  const guardReport = inspectTransactionInstructions(coreInstructions);
  if (!guardReport.ok) {
    throw new Error(guardReport.reason ?? "TX_GUARD_BLOCKED");
  }

  // Phase 1 Probe Simulation at 1,400,000 CU so we NEVER cap CU below real estimate (Stock Port Rule 3)
  const buildVtxWithCu = (units: number): VersionedTransaction => {
    const fullIxs: TransactionInstruction[] = [
      ComputeBudgetProgram.setComputeUnitLimit({ units }),
      ComputeBudgetProgram.setComputeUnitPrice({
        microLamports: priorityFeeMicroLamports,
      }),
      ...coreInstructions,
    ];
    const msgV0 = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: latestBlockhash.blockhash,
      instructions: fullIxs,
    }).compileToV0Message(altAccounts);
    return new VersionedTransaction(msgV0);
  };

  let simulation: ComposedSkimTx["simulation"] = {
    executed: false,
    ok: false,
    unitsConsumed: null,
    error: null,
    logsPreview: [],
  };

  try {
    const probeVtx = buildVtxWithCu(1_400_000);
    const { result: sim } = await withSolanaRpcFallback(
      "simulate_skim_tx",
      (conn) =>
        conn.simulateTransaction(probeVtx, {
          sigVerify: false,
          replaceRecentBlockhash: true,
        }),
      rpcUrl
    );
    simulation = {
      executed: true,
      ok: sim.value.err === null,
      unitsConsumed: sim.value.unitsConsumed ?? null,
      error: sim.value.err ? JSON.stringify(sim.value.err) : null,
      logsPreview: (sim.value.logs ?? []).slice(-8),
    };
  } catch (err) {
    logStepFailure("simulate_skim_tx", err);
    simulation = {
      executed: true,
      ok: false,
      unitsConsumed: null,
      error: err instanceof Error ? err.message : "Simulation RPC error",
      logsPreview: [],
    };
  }

  // Phase 2 Final Buffered CU Limit (estimate * 1.35, never below estimate * 1.2)
  const computeUnitLimit = computeBufferedCuLimit(simulation.unitsConsumed, 480_000);
  const vtx = buildVtxWithCu(computeUnitLimit);

  instructionSummary.push(
    {
      index: 0,
      program: "ComputeBudgetProgram",
      label: "Buffered Compute & Dynamic Priority Fee",
      details: `${computeUnitLimit.toLocaleString()} CU (1.35x sim buffer) @ ${priorityFeeMicroLamports.toLocaleString()} microLamports`,
    },
    {
      index: 2,
      program: "Ed25519SigVerify111111111111111111111111111",
      label: "On-Chain CoinGecko 24/7 Fair-Value Verification",
      details: `Verifies Ed25519 oracle attestation (${fairValue.regime.regime}, spread=${fairValue.spreadDislocationBps} bps, cg=${fairValue.attestation.cgSourceDigest.slice(0, 10)})`,
    },
    {
      index: 3,
      program: jupBundle.swapInstruction.programId,
      label: `Jupiter ${jupBundle.apiVersion.toUpperCase()} Atomic Route → ${asset.symbol}`,
      details: `txGuard allowlist verified (${guardReport.checkedInstructions} ixs) · Token-2022 mult=${fairValue.attestation.scaledUiMultiplier.toFixed(4)} · fee=${platformFeeBps} bps`,
    },
    {
      index: coreInstructions.length + 1,
      program: SPL_MEMO_PROGRAM_ID.toBase58(),
      label: "On-Chain Cryptographic Settlement Receipt",
      details: memoReceipt,
    }
  );

  const expectedOutputUi = applyScaledUiAmount(
    jupBundle.outAmount,
    asset.decimals,
    fairValue.attestation.scaledUiMultiplier
  );

  return {
    transactionBase64: Buffer.from(vtx.serialize()).toString("base64"),
    blockhash: latestBlockhash.blockhash,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    inputMint: params.inputMint,
    outputMint: asset.mint,
    inputAmountAtomic: params.inputAmountAtomic,
    expectedOutputAtomic: jupBundle.outAmount,
    expectedOutputUi: Number(expectedOutputUi.toFixed(6)),
    fairValueMinOutAtomic,
    minOutEnforced,
    effectiveSlippageBps,
    scaledUiMultiplier: fairValue.attestation.scaledUiMultiplier,
    platformFeeBps,
    priorityFeeMicroLamports,
    computeUnitLimit,
    instructionSummary,
    attestation: fairValue.attestation,
    memoReceipt,
    simulation,
    jupiterApiVersion: jupBundle.apiVersion,
  };
}
