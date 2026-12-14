import { NextResponse } from "next/server";
import {
  ALLOWED_SOLANA_PROGRAMS,
  detectMarketRegime,
  getAttestationKeypair,
  SOLANA_RWA_ASSETS,
} from "@skim/core";

export const dynamic = "force-dynamic";

/**
 * Authoritative Machine-Readable Runtime Schema Introspection (`dev.fun` pattern).
 * Lets AI agents (Codex, OpenClaw, Cursor) dynamically discover every
 * live SKIM endpoint, verified Solana Token-2022 RWA mint, x402 terms, and program allowlist.
 */
export async function GET() {
  const signer = getAttestationKeypair();
  const regime = detectMarketRegime();

  return NextResponse.json({
    protocol: "AGENTRAIL",
    version: "0.4.0",
    attribution: "Data by CoinGecko API",
    network: "solana-mainnet",
    securityModel: {
      custody: "non-custodial; unsigned transactions only; local burner agent keypair",
      unlimitedApprovals: false,
      computeUnitPolicy: "probe_sim_1400k_then_1.35x_buffered_floor_1.2x",
      oracleSignerPubkey: signer.publicKeyBase58,
      allowlistedProgramsCount: Object.keys(ALLOWED_SOLANA_PROGRAMS).length,
      allowlistedPrograms: ALLOWED_SOLANA_PROGRAMS,
    },
    marketRegime: regime,
    skillsMarkdownUrl: "/skills/skim.md",
    mcpHttpEndpoint: "/api/mcp",
    endpoints: [
      { method: "GET", path: "/api/v1/health", description: "Protocol & CoinGecko Analyst status" },
      { method: "GET", path: "/api/v1/introspection", description: "Authoritative runtime schema" },
      { method: "GET", path: "/api/v1/agent/scan", description: "Autonomous CoinGecko opportunity scan + risk policy gate" },
      { method: "POST", path: "/api/v1/agent/execute", description: "Guarded atomic Solana v0 tx composer with Builder Code fee split" },
      { method: "GET", path: "/api/v1/builders", description: "Live Solana Builder Codes & fee revenue ledger" },
      { method: "POST", path: "/api/v1/builders", description: "Register a new Solana Builder Code" },
      { method: "GET", path: "/api/v1/fair-value", description: "24/7 Perp Fair-Value + Token-2022 TLV state for all RWAs" },
      { method: "GET", path: "/api/v1/receipt/{wallet}", description: "Signed FIFO + wick-filtered MFE Round-Trip Receipt" },
      { method: "GET", path: "/api/v1/megafilter", description: "CoinGecko /coins/megafilter tokenized stock screener" },
      { method: "POST", path: "/api/mcp", description: "Stateless Streamable HTTP MCP JSON-RPC 2.0 endpoint" },
    ],
    supportedRwas: SOLANA_RWA_ASSETS.map((a) => ({
      id: a.id,
      symbol: a.symbol,
      underlyingSymbol: a.underlyingSymbol,
      mint: a.mint,
      decimals: a.decimals,
      program: a.program,
      issuer: a.issuer,
    })),
  });
}
