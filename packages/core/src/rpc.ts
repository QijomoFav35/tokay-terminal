import { Connection } from "@solana/web3.js";
import { logStepFailure } from "./safe-error.js";

const PUBLIC_FALLBACK_RPCS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
];

/**
 * Resolves an ordered, deduplicated Solana mainnet RPC fallback chain (Stock Port Rule 7).
 * Never silently stalls on a single rate-limited free-tier RPC.
 */
export function getSolanaRpcChain(primaryOverride?: string): string[] {
  const candidates = [
    primaryOverride,
    process.env.SOLANA_RPC_URL,
    process.env.SOLANA_RPC_FALLBACK_URL,
    ...PUBLIC_FALLBACK_RPCS,
  ]
    .map((u) => (u ?? "").trim())
    .filter((u) => u.startsWith("http://") || u.startsWith("https://"));

  return Array.from(new Set(candidates));
}

/**
 * Executes a Solana RPC call across the ordered fallback chain, logging any failed hop
 * with URLs/keys stripped (Stock Port Rules 6 & 7).
 */
export async function withSolanaRpcFallback<T>(
  operationName: string,
  fn: (connection: Connection) => Promise<T>,
  primaryOverride?: string
): Promise<{ result: T; rpcIndex: number }> {
  const urls = getSolanaRpcChain(primaryOverride);
  let lastError: unknown = new Error("No Solana RPC URLs configured");

  for (let i = 0; i < urls.length; i++) {
    try {
      const connection = new Connection(urls[i], "confirmed");
      const result = await fn(connection);
      return { result, rpcIndex: i };
    } catch (err) {
      lastError = err;
      logStepFailure(`solana_rpc:${operationName}`, err, {
        rpcIndex: i,
        remainingFallbacks: urls.length - i - 1,
      });
    }
  }

  throw lastError;
}
