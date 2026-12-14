import { withSolanaRpcFallback } from "./rpc.js";
import { USDC_MINT } from "./rwa-registry.js";

export interface X402PaymentChallenge {
  protocol: "x402-solana-v1";
  network: "solana-mainnet";
  mint: string;
  symbol: "USDC";
  amountAtomic: string;
  amountUsd: string;
  payTo: string;
  description: string;
  headerFormat: "X-Payment: <solana_tx_signature>";
}

export interface X402CheckResult {
  allowed: boolean;
  enforced: boolean;
  paid: boolean;
  txSignature?: string;
  challenge: X402PaymentChallenge;
  headers: Record<string, string>;
  error?: string;
}

const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";

/**
 * Solana x402 HTTP Micropayment Gate for AI Agents & Protocol Callers.
 * - When X402_ENFORCE=true: verifies a real confirmed Solana mainnet USDC transfer
 *   to X402_PAY_TO_WALLET from the `X-Payment` header before serving paid oracle/execution responses.
 * - When X402_ENFORCE=false (default for open hackathon demo): allows requests while attaching
 *   full x402 discovery headers so autonomous agents can inspect pricing & settlement instructions.
 */
export async function verifySolanaX402Request(params: {
  paymentHeader: string | null;
  resourceDescription: string;
  rpcUrl?: string;
}): Promise<X402CheckResult> {
  const enforced = (process.env.X402_ENFORCE ?? "false").toLowerCase() === "true";
  const amountAtomic = (process.env.X402_PRICE_USDC_ATOMIC ?? "10000").trim(); // $0.01 USDC
  const payTo = (
    process.env.X402_PAY_TO_WALLET ??
    process.env.SKIM_FEE_WALLET ??
    "SKiMFeeVaU1t1111111111111111111111111111111"
  ).trim();

  const amountUsd = (Number(amountAtomic) / 1_000_000).toFixed(4);
  const challenge: X402PaymentChallenge = {
    protocol: "x402-solana-v1",
    network: "solana-mainnet",
    mint: USDC_MINT,
    symbol: "USDC",
    amountAtomic,
    amountUsd,
    payTo,
    description: params.resourceDescription,
    headerFormat: "X-Payment: <solana_tx_signature>",
  };

  const baseHeaders: Record<string, string> = {
    "X-402-Protocol": challenge.protocol,
    "X-402-Network": challenge.network,
    "X-402-Mint": challenge.mint,
    "X-402-Price-Usdc": challenge.amountUsd,
    "X-402-Pay-To": challenge.payTo,
  };

  const sig = params.paymentHeader?.trim();
  if (!sig) {
    if (!enforced) {
      return {
        allowed: true,
        enforced: false,
        paid: false,
        challenge,
        headers: { ...baseHeaders, "X-402-Status": "open-demo-mode" },
      };
    }
    return {
      allowed: false,
      enforced: true,
      paid: false,
      challenge,
      headers: {
        ...baseHeaders,
        "X-402-Status": "payment-required",
        "X-Payment-Required": JSON.stringify(challenge),
      },
      error: `Payment required: send ${amountUsd} USDC on Solana to ${payTo} and pass signature in X-Payment header.`,
    };
  }

  // Verify real Solana mainnet transaction transfer on-chain via multi-RPC fallback
  try {
    const rpcUrl = params.rpcUrl ?? process.env.SOLANA_RPC_URL ?? DEFAULT_SOLANA_RPC;
    const { result: tx } = await withSolanaRpcFallback(
      "x402_verify_tx",
      (connection) =>
        connection.getParsedTransaction(sig, {
          maxSupportedTransactionVersion: 0,
          commitment: "confirmed",
        }),
      rpcUrl
    );

    if (!tx || tx.meta?.err) {
      return {
        allowed: !enforced,
        enforced,
        paid: false,
        txSignature: sig,
        challenge,
        headers: { ...baseHeaders, "X-402-Status": "invalid-payment-tx" },
        error: "Transaction not found or failed on Solana mainnet.",
      };
    }

    const requiredAtomic = BigInt(amountAtomic);
    const postBalances = tx.meta?.postTokenBalances ?? [];
    const preBalances = tx.meta?.preTokenBalances ?? [];

    let verifiedPaid = false;
    for (const post of postBalances) {
      if (post.mint !== USDC_MINT || post.owner !== payTo) continue;
      const pre = preBalances.find((p) => p.accountIndex === post.accountIndex);
      const postAmt = BigInt(post.uiTokenAmount.amount || "0");
      const preAmt = BigInt(pre?.uiTokenAmount.amount || "0");
      if (postAmt - preAmt >= requiredAtomic) {
        verifiedPaid = true;
        break;
      }
    }

    if (verifiedPaid) {
      return {
        allowed: true,
        enforced,
        paid: true,
        txSignature: sig,
        challenge,
        headers: {
          ...baseHeaders,
          "X-402-Status": "paid-verified",
          "X-402-Receipt": sig,
        },
      };
    }

    return {
      allowed: !enforced,
      enforced,
      paid: false,
      txSignature: sig,
      challenge,
      headers: { ...baseHeaders, "X-402-Status": "insufficient-payment" },
      error: `USDC transfer to ${payTo} below required ${amountAtomic} atomic units.`,
    };
  } catch (err) {
    return {
      allowed: !enforced,
      enforced,
      paid: false,
      txSignature: sig,
      challenge,
      headers: { ...baseHeaders, "X-402-Status": "verification-error" },
      error: err instanceof Error ? err.message : "Failed to verify x402 tx",
    };
  }
}
