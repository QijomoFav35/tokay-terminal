import {
  ComputeBudgetProgram,
  Ed25519Program,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { sha256Canonical, signEd25519Message } from "./attestation.js";
import { withSolanaRpcFallback } from "./rpc.js";
import { computeBufferedCuLimit, inspectTransactionInstructions } from "./tx-guard.js";

const SPL_MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
);

export interface ComposedCommitmentTx {
  transactionBase64: string;
  blockhash: string;
  commitmentId: string;
  memoText: string;
  ed25519SignerPubkey: string;
  ed25519SignatureHex: string;
  computeUnitLimit: number;
  simulation: {
    executed: boolean;
    ok: boolean;
    unitsConsumed: number | null;
    error: string | null;
  };
}

/**
 * Composes an unsigned, non-custodial Solana v0 VersionedTransaction that cryptographically
 * anchors a Flatline Survival Contract or Arena Pick on Solana mainnet using:
 *   1. Buffered ComputeBudgetProgram
 *   2. Native Solana Ed25519Program verifying our CoinGecko snapshot commitment inside the validator runtime
 *   3. SPL Memo v2 immutable position commitment signed by the user's wallet
 * Strictly verified by `txGuard` allowlist and pre-flight `simulateTransaction`.
 */
export async function composeSignedCommitmentTx(params: {
  userPublicKey: string;
  kind: "FLATLINE" | "ARENA";
  marketId: string;
  symbol: string;
  side: string;
  stakeSol: number;
  snapshotPriceUsd: number;
  rpcUrl?: string;
}): Promise<ComposedCommitmentTx> {
  const payer = new PublicKey(params.userPublicKey);
  const tsSec = Math.floor(Date.now() / 1000);
  const digest = sha256Canonical({
    kind: params.kind,
    wallet: params.userPublicKey,
    marketId: params.marketId,
    symbol: params.symbol,
    side: params.side,
    stakeSol: params.stakeSol,
    snapshotPriceUsd: Number(params.snapshotPriceUsd.toFixed(6)),
    tsSec,
  });

  const commitmentMsg = `PULSE_${params.kind}_V1:${digest.slice(0, 32)}`;
  const signed = signEd25519Message(commitmentMsg);
  const memoText = `PULSE|${params.kind}|${params.symbol}|${params.side}|${params.stakeSol}SOL|${digest.slice(0, 12)}`;

  const coreIxs: TransactionInstruction[] = [
    Ed25519Program.createInstructionWithPublicKey({
      publicKey: bs58.decode(signed.signerPubkeyBase58),
      message: Buffer.from(commitmentMsg, "utf8"),
      signature: Buffer.from(signed.signatureHex, "hex"),
    }),
    new TransactionInstruction({
      programId: SPL_MEMO_PROGRAM_ID,
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      data: Buffer.from(memoText, "utf8"),
    }),
  ];

  const guard = inspectTransactionInstructions(coreIxs);
  if (!guard.ok) {
    throw new Error(guard.reason ?? "TX_GUARD_BLOCKED");
  }

  const { result: latestBlockhash } = await withSolanaRpcFallback(
    "commitment_blockhash",
    (conn) => conn.getLatestBlockhash("confirmed"),
    params.rpcUrl
  );

  const buildVtx = (units: number) =>
    new VersionedTransaction(
      new TransactionMessage({
        payerKey: payer,
        recentBlockhash: latestBlockhash.blockhash,
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units }),
          ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 15_000 }),
          ...coreIxs,
        ],
      }).compileToV0Message()
    );

  let simulation: ComposedCommitmentTx["simulation"] = {
    executed: false,
    ok: false,
    unitsConsumed: null,
    error: null,
  };

  try {
    const probe = buildVtx(400_000);
    const { result: sim } = await withSolanaRpcFallback(
      "simulate_commitment",
      (conn) =>
        conn.simulateTransaction(probe, {
          sigVerify: false,
          replaceRecentBlockhash: true,
        }),
      params.rpcUrl
    );
    simulation = {
      executed: true,
      ok: sim.value.err === null,
      unitsConsumed: sim.value.unitsConsumed ?? null,
      error: sim.value.err ? JSON.stringify(sim.value.err) : null,
    };
  } catch (err) {
    simulation = {
      executed: true,
      ok: false,
      unitsConsumed: null,
      error: err instanceof Error ? err.message : "Simulation failed",
    };
  }

  const computeUnitLimit = computeBufferedCuLimit(
    simulation.unitsConsumed,
    250_000
  );
  const vtx = buildVtx(computeUnitLimit);

  return {
    transactionBase64: Buffer.from(vtx.serialize()).toString("base64"),
    blockhash: latestBlockhash.blockhash,
    commitmentId: `cmt_${digest.slice(0, 10)}`,
    memoText,
    ed25519SignerPubkey: signed.signerPubkeyBase58,
    ed25519SignatureHex: signed.signatureHex,
    computeUnitLimit,
    simulation,
  };
}
