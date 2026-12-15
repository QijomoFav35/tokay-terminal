/** Solana Explorer link on devnet. Kept apart from the wallet code so pages that only link to chain stay light. */
export const explorer = (sig: string, kind: "tx" | "address" = "tx") => `https://explorer.solana.com/${kind}/${sig}?cluster=devnet`;
