import { PublicKey } from "@solana/web3.js";
import { NextRequest, NextResponse } from "next/server";
import {
  logStepFailure,
  toSafeUserError,
  withSolanaRpcFallback,
} from "@skim/core";

export const dynamic = "force-dynamic";

const USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

export async function GET(req: NextRequest) {
  try {
    const raw = (req.nextUrl.searchParams.get("wallet") ?? "").trim();
    if (!raw) {
      return NextResponse.json({ error: "wallet is required" }, { status: 400 });
    }
    const pk = new PublicKey(raw);

    const [{ result: lamports }, { result: tokenAccounts }] = await Promise.all([
      withSolanaRpcFallback("agent_sol_balance", (conn) => conn.getBalance(pk)),
      withSolanaRpcFallback("agent_usdc_balance", (conn) =>
        conn.getParsedTokenAccountsByOwner(pk, { mint: USDC_MINT })
      ).catch(() => ({ result: { value: [] }, rpcUrl: "" })),
    ]);

    const usdcBalance = tokenAccounts.value.reduce((sum, acc) => {
      const ui = acc.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0;
      return sum + Number(ui);
    }, 0);

    return NextResponse.json({
      wallet: pk.toBase58(),
      solBalance: Number((lamports / 1e9).toFixed(4)),
      usdcBalance: Number(usdcBalance.toFixed(2)),
    });
  } catch (err) {
    logStepFailure("api:agent_balance", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not fetch Solana wallet balance") },
      { status: 400 }
    );
  }
}
