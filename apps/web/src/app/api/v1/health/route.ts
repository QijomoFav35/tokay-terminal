import { NextResponse } from "next/server";
import {
  CoinGeckoClient,
  detectMarketRegime,
  getAttestationKeypair,
  SOLANA_RWA_ASSETS,
} from "@skim/core";

export const dynamic = "force-dynamic";

export async function GET() {
  const cg = new CoinGeckoClient();
  const signer = getAttestationKeypair();
  const regime = detectMarketRegime();

  return NextResponse.json({
    status: "ok",
    protocol: "SKIM Protocol v0.1",
    attribution: "Data by CoinGecko API",
    coingeckoAnalystConfigured: cg.hasProKey,
    solanaRpcConfigured: Boolean(process.env.SOLANA_RPC_URL),
    attestationSignerPubkey: signer.publicKeyBase58,
    marketRegime: regime,
    supportedRwas: SOLANA_RWA_ASSETS.map((a) => ({
      id: a.id,
      symbol: a.symbol,
      underlyingSymbol: a.underlyingSymbol,
      mint: a.mint,
      program: a.program,
    })),
    x402Enforced: (process.env.X402_ENFORCE ?? "false").toLowerCase() === "true",
    platformFeeBps: Number(process.env.SKIM_PLATFORM_FEE_BPS ?? 25),
  });
}
