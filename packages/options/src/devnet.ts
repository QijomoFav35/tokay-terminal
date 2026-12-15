/** Public devnet addresses for the options pool, written by scripts/options-devnet-setup.ts. */
export const DEVNET = {
  rpc: "https://api.devnet.solana.com",
  programId: "8N1ih8irEuAST5UX3StAA7HzucSdgHu5n9KHSwenWGJj",
  testUsdcMint: "2Hr3RiBMnEpbQQWxJFEkTxoF3jSLda6bYHBhyYHMFm3V",
  /** Test USDC mint authority: the price signer (moved on Dec 15, 2026, tx 2oJBHyT5r5jZRQcPn6AaDj2z2qZtbsMS9FQvCE9E3x19wdr229eSXUP35SKVtvFDva2TPE8PhptnZfrVHqPUVQXk). */
  faucetAuthority: "AcCHaVHykM9FNMNw5rMbE3rPv21EyLrB4o4FEaZZ5uAG",
  pool: "kQeuL3sphgJkHiCjWYntx1KNbQCkeHEaG18djxy3rvy",
  vault: "H4bUk8GM6VEdQ524Qt9HNtaFKbPUe8WMG6vqfVuqcvZu",
  priceSigner: "AcCHaVHykM9FNMNw5rMbE3rPv21EyLrB4o4FEaZZ5uAG",
} as const;
