/**
 * Live Mainnet Route & Data Verification Script (Stock Port Playbook Rules 2 & 9).
 * Imports the EXACT SAME constants from `@skim/core` that the production app uses.
 * Prints explicit PASS / FAIL lines for every RWA mint, Token-2022 TLV state,
 * CoinGecko API feed, and Fair-Value Attestation.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  CoinGeckoClient,
  computeRwaFairValue,
  fetchToken2022MintState,
  SOLANA_RWA_ASSETS,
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
  const cg = new CoinGeckoClient();
  let failures = 0;

  console.log("=== SKIM Live Mainnet Route & Mint Verification ===");
  console.log(
    `CoinGecko Analyst Key: ${cg.hasProKey ? "CONFIGURED (live pro-api)" : "NOT SET (public/RPC checks only)"}`
  );

  for (const asset of SOLANA_RWA_ASSETS) {
    try {
      const mintState = await fetchToken2022MintState(
        process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com",
        asset.mint
      );
      const programMatches = mintState.exists && mintState.programKind === asset.program;
      const status = programMatches ? "PASS" : "FAIL";
      if (!programMatches) failures++;
      console.log(
        `[${status}] RPC Mint ${asset.symbol.padEnd(6)} | prog=${mintState.programKind} dec=${mintState.decimals} mult=${mintState.scaledUiMultiplier.toFixed(6)} exts=${mintState.extensions.length}`
      );
    } catch (err) {
      failures++;
      console.log(
        `[FAIL] RPC Mint ${asset.symbol.padEnd(6)} | ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // Verify live 24/7 Fair-Value + Ed25519 signature on primary Gold & Equity mints
  for (const rwaId of ["gold-gldx", "nvda-nvdax"]) {
    try {
      const fv = await computeRwaFairValue(rwaId, { cgClient: cg });
      const sigOk = verifyEd25519Message(
        fv.attestation.canonicalMessage,
        fv.attestation.signatureHex,
        fv.attestation.signerPubkeyBase58
      );
      const ok = sigOk && fv.attestation.cgSourceDigest.length > 0;
      if (!ok) failures++;
      console.log(
        `[${ok ? "PASS" : "FAIL"}] FairValue ${fv.asset.symbol.padEnd(6)} | fv=$${fv.perpFairPriceUsd.toFixed(2)} spread=${fv.spreadDislocationBps}bps guard=${fv.guardStatus} ed25519=${sigOk}`
      );
    } catch (err) {
      failures++;
      console.log(
        `[FAIL] FairValue ${rwaId} | ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  if (cg.hasProKey) {
    try {
      const mf = await cg.getCoinsMegafilter({
        category: "tokenized-stock",
        perPage: 5,
      });
      const ok = mf.coins.length > 0;
      if (!ok) failures++;
      console.log(
        `[${ok ? "PASS" : "FAIL"}] CoinGecko /coins/megafilter | returned ${mf.coins.length} tokenized stocks`
      );
    } catch (err) {
      failures++;
      console.log(
        `[FAIL] CoinGecko /coins/megafilter | ${err instanceof Error ? err.message : String(err)}`
      );
    }
  } else {
    console.log(
      "[SKIP] CoinGecko Analyst endpoints (/onchain/wallets, /rwas, /derivatives/underlyings, /coins/megafilter) — add COINGECKO_PRO_API_KEY to apps/web/.env.local"
    );
  }

  console.log(`\nSummary: ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} FAILURE(S)`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
