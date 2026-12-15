/**
 * One-time devnet setup for the options pool. Safe to rerun: each step checks chain state first.
 *
 *   npx tsx scripts/options-devnet-setup.ts
 *
 * - Test USDC mint (6 decimals). Mint authority: /root/.tokay/test-usdc-authority.json (kept out of Git).
 * - Pool: authority = the deploy wallet, price signer = /root/.tokay/price-signer.json,
 *   limits 50% locked / 15% per asset / 2% per position.
 * - Funds the pool with 1,000,000 test USDC.
 * Writes public addresses to packages/options/src/devnet.ts.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { ata, createAtaIx, fundPoolIx, initMintIx, initPoolIx, mintToIx, poolPda, toUsdcUnits, vaultPda, TOKEN_PROGRAM_ID } from "../packages/options/src/chain.js";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const load = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const ensureKey = (p: string) => {
  if (!existsSync(p)) writeFileSync(p, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return load(p);
};

async function main() {
  const c = new Connection(RPC, "confirmed");
  const admin = load("/root/.config/solana/id.json");
  const signer = load("/root/.tokay/price-signer.json");
  const mintAuth = ensureKey("/root/.tokay/test-usdc-authority.json");
  const mint = ensureKey("/root/.tokay/test-usdc-mint.json");
  const send = (ixs: Parameters<Transaction["add"]>, extra: Keypair[] = []) =>
    sendAndConfirmTransaction(c, new Transaction().add(...ixs), [admin, ...extra], { commitment: "confirmed" });

  if (!(await c.getAccountInfo(mint.publicKey))) {
    const rent = await c.getMinimumBalanceForRentExemption(82);
    console.log("mint", await send([
      SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint.publicKey, lamports: rent, space: 82, programId: TOKEN_PROGRAM_ID }),
      initMintIx(mint.publicKey, mintAuth.publicKey),
    ], [mint]));
  }
  // The faucet's mint authority pays its own fees on Render.
  if ((await c.getBalance(mintAuth.publicKey)) < 0.5e9) {
    console.log("fund faucet", await send([SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: mintAuth.publicKey, lamports: 1e9 })]));
  }
  const pool = poolPda();
  if (!(await c.getAccountInfo(pool))) {
    console.log("init pool", await send([initPoolIx({ authority: admin.publicKey, mint: mint.publicKey, priceSigner: signer.publicKey, limits: [5000, 1500, 200] })]));
  }
  const vault = vaultPda(pool);
  const vaultBal = Number((await c.getTokenAccountBalance(vault)).value.amount);
  if (vaultBal === 0) {
    const adminToken = ata(admin.publicKey, mint.publicKey);
    console.log("fund pool", await send([
      createAtaIx(admin.publicKey, admin.publicKey, mint.publicKey),
      mintToIx(mint.publicKey, adminToken, mintAuth.publicKey, toUsdcUnits(1_000_000)),
      fundPoolIx({ authority: admin.publicKey, authorityToken: adminToken, amount: toUsdcUnits(1_000_000) }),
    ], [mintAuth]));
  }
  const out = `/** Public devnet addresses for the options pool, written by scripts/options-devnet-setup.ts. */
export const DEVNET = {
  rpc: "https://api.devnet.solana.com",
  programId: "8N1ih8irEuAST5UX3StAA7HzucSdgHu5n9KHSwenWGJj",
  testUsdcMint: "${mint.publicKey.toBase58()}",
  faucetAuthority: "${mintAuth.publicKey.toBase58()}",
  pool: "${pool.toBase58()}",
  vault: "${vault.toBase58()}",
  priceSigner: "${signer.publicKey.toBase58()}",
} as const;
`;
  writeFileSync("packages/options/src/devnet.ts", out);
  console.log(out, "vault balance", (await c.getTokenAccountBalance(vault)).value.uiAmountString);
}

main().catch((e) => { console.error(e); process.exit(1); });
