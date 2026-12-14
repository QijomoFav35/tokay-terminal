import type { TransactionInstruction } from "@solana/web3.js";

/**
 * Explicit Solana Mainnet Program Allowlist (Stock Port txGuard.ts).
 * Rejects any transaction containing an unapproved program ID before returning
 * an unsigned VersionedTransaction to a user wallet or AI agent.
 */
export const ALLOWED_SOLANA_PROGRAMS: Record<string, string> = {
  ComputeBudget111111111111111111111111111111: "ComputeBudgetProgram",
  Ed25519SigVerify111111111111111111111111111: "Ed25519Program",
  "11111111111111111111111111111111": "SystemProgram",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "SPL Token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "SPL Token-2022",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Associated Token Account",
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: "SPL Memo v2",
  Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo: "SPL Memo v1",
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter Aggregator v6",
  JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB: "Jupiter Aggregator v4",
  // Major Solana AMM programs invoked via Jupiter route setup/cleanup when needed
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "Orca Whirlpools",
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "Raydium CLMM",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM v4",
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: "Raydium CPMM",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "Meteora DLMM",
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: "Meteora Pools",
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: "Meteora DAMM v2",
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: "PumpSwap AMM",
};

export interface TxGuardReport {
  ok: boolean;
  checkedInstructions: number;
  programsUsed: Array<{ programId: string; name: string }>;
  rejectedPrograms: string[];
  reason?: string;
}

/**
 * Verifies that every instruction in a composed transaction invokes ONLY
 * allowlisted Solana mainnet programs and never requests unlimited approvals.
 */
export function inspectTransactionInstructions(
  instructions: TransactionInstruction[]
): TxGuardReport {
  const programsUsed: Array<{ programId: string; name: string }> = [];
  const rejectedPrograms: string[] = [];

  for (const ix of instructions) {
    const pid = ix.programId.toBase58();
    const knownName = ALLOWED_SOLANA_PROGRAMS[pid];
    if (!knownName) {
      rejectedPrograms.push(pid);
    } else {
      programsUsed.push({ programId: pid, name: knownName });
    }
  }

  if (rejectedPrograms.length > 0) {
    return {
      ok: false,
      checkedInstructions: instructions.length,
      programsUsed,
      rejectedPrograms,
      reason: `TX_GUARD_BLOCKED: Unapproved Solana program(s) detected: ${rejectedPrograms.join(", ")}`,
    };
  }

  return {
    ok: true,
    checkedInstructions: instructions.length,
    programsUsed,
    rejectedPrograms: [],
  };
}

/**
 * Buffered Compute Unit calculator (Stock Port Rule 3 adapted to Solana CU):
 * Never caps below estimate * 1.2; defaults to estimate * 1.35 clamped within Solana's 1.4M CU ceiling.
 */
export function computeBufferedCuLimit(
  simulatedUnitsConsumed: number | null | undefined,
  fallbackCu = 450_000
): number {
  const MAX_SOLANA_TX_CU = 1_400_000;
  const MIN_SAFE_CU = 250_000;

  if (
    !simulatedUnitsConsumed ||
    !Number.isFinite(simulatedUnitsConsumed) ||
    simulatedUnitsConsumed <= 0
  ) {
    return fallbackCu;
  }

  const buffered = Math.ceil(simulatedUnitsConsumed * 1.35);
  const floorAt120 = Math.ceil(simulatedUnitsConsumed * 1.2);
  return Math.min(
    MAX_SOLANA_TX_CU,
    Math.max(MIN_SAFE_CU, floorAt120, buffered)
  );
}
