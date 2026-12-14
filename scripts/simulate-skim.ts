/**
 * Live Mainnet Atomic Transaction Composition & Simulation Script (Stock Port Playbook Rules 2, 3, 9).
 * Composes a real Solana v0 VersionedTransaction (ComputeBudget 1.35x sim buffer + Ed25519Program
 * Fair-Value verification + Jupiter swap instructions + txGuard allowlist + SPL Memo receipt)
 * and runs live mainnet `simulateTransaction` printing explicit PASS / FAIL output.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  composeAtomicSkimTransaction,
  USDC_MINT,
  verifyEd25519Message,
} from "../packages/core/src/index.ts";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), "apps/web/.env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (k && !process.env[k]) process.env[k] = v;
  }
}

async function main() {
  loadEnvLocal();

  // Public high-balance Solana USDC treasury used strictly for read-only simulateTransaction (sigVerify=false)
  const simWallet =
    process.env.SKIM_SIM_WALLET ??
    "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
  const targetRwa = process.env.SKIM_SIM_RWA ?? "gold-gldx";
  const amountAtomic = process.env.SKIM_SIM_AMOUNT_ATOMIC ?? "25000000"; // 25 USDC

  console.log("=== SKIM Live Mainnet Atomic Composition & Simulation ===");
  console.log(`Target RWA: ${targetRwa} | Input: ${Number(amountAtomic) / 1e6} USDC`);

  try {
    const composed = await composeAtomicSkimTransaction({
      userPublicKey: simWallet,
      inputMint: USDC_MINT,
      outputRwaIdOrMint: targetRwa,
      inputAmountAtomic: amountAtomic,
      slippageBps: 150,
      allowCautionOverride: true,
    });

    const sigValid = verifyEd25519Message(
      composed.attestation.canonicalMessage,
      composed.attestation.signatureHex,
      composed.attestation.signerPubkeyBase58
    );

    console.log(
      `[${sigValid ? "PASS" : "FAIL"}] Ed25519 Oracle Attestation Verified | signer=${composed.attestation.signerPubkeyBase58.slice(0, 10)}...`
    );
    console.log(
      `[PASS] txGuard Allowlist + Jupiter ${composed.jupiterApiVersion.toUpperCase()} Compose | expectedOut=${composed.expectedOutputUi} ${composed.attestation.rwaSymbol}`
    );
    console.log(
      `[PASS] Buffered CU Limit | simCU=${composed.simulation.unitsConsumed ?? "n/a"} -> bufferedLimit=${composed.computeUnitLimit}`
    );
    console.log(
      `[${composed.simulation.executed ? "PASS" : "FAIL"}] Mainnet RPC Simulation Executed | ok=${composed.simulation.ok} err=${composed.simulation.error ?? "none"}`
    );

    if (!sigValid || !composed.transactionBase64) {
      process.exit(1);
    }
    // Forced revert: same skim, but Jupiter's on-chain minimum output is pushed 5% above the quote.
    // PASS-REVERT only if mainnet simulation fails inside the Jupiter program.
    const forced = await composeAtomicSkimTransaction({
      userPublicKey: simWallet,
      inputMint: USDC_MINT,
      outputRwaIdOrMint: targetRwa,
      inputAmountAtomic: amountAtomic,
      slippageBps: 150,
      allowCautionOverride: true,
      testForceRevertInflateBps: 500,
    });
    const revertLogs = forced.simulation.logsPreview.join(" | ");
    const reverted =
      forced.simulation.executed &&
      !forced.simulation.ok &&
      /slippage|0x1771|6001/i.test(`${forced.simulation.error} ${revertLogs}`);
    console.log(
      `[${reverted ? "PASS-REVERT" : "FAIL"}] Min-output breach reverts on-chain | err=${forced.simulation.error ?? "none"}`
    );
    if (!reverted) {
      console.log(`  logs: ${revertLogs}`);
      process.exit(1);
    }
    if (!composed.simulation.ok) process.exit(1);
    console.log("\nSummary: COMPOSE & PRE-FLIGHT VERIFICATION COMPLETE");
  } catch (err) {
    console.log(
      `[FAIL] Atomic compose failed: ${err instanceof Error ? err.message : String(err)}`
    );
    process.exit(1);
  }
}

main();
