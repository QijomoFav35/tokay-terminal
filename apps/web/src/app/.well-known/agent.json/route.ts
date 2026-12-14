import { NextRequest, NextResponse } from "next/server";
import { ALLOWED_SOLANA_PROGRAMS, getAttestationKeypair } from "@skim/core";

export const dynamic = "force-dynamic";

/**
 * Standard Machine-Discoverable A2A Agent Card (/.well-known/agent.json).
 * Allows external AI agents (OpenClaw, Codex, AutoGen, LangGraph)
 * to automatically discover our Solana execution rail, CoinGecko Analyst signals,
 * Builder-Code fee splits, x402 USDC payment headers, and Streamable HTTP MCP tools.
 */
export async function GET(req: NextRequest) {
  const origin = `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  const signer = getAttestationKeypair();

  return NextResponse.json(
    {
      schemaVersion: "a2a-agent-card-1.0",
      name: "AgentRail Solana Execution Floor",
      description:
        "Deterministic autonomous Solana execution rail & Builder-Code fee router powered by CoinGecko Analyst API, Token-2022 ScaledUiAmount TLV decoding, native Ed25519Program verification, txGuard allowlist, and Jupiter v2.",
      url: origin,
      attribution: "Data by CoinGecko API",
      network: "solana-mainnet",
      oracleSignerPubkey: signer.publicKeyBase58,
      protocols: {
        mcp: {
          transport: "streamable-http-jsonrpc",
          endpoint: `${origin}/api/mcp`,
          skillsMarkdown: `${origin}/skills/skim.md`,
        },
        rest: {
          introspection: `${origin}/api/v1/introspection`,
          liveFloor: `${origin}/api/v1/floor`,
          optionsChain: `${origin}/api/v1/options/chain`,
          optionsOrder: `${origin}/api/v1/options/order`,
          scanOpportunities: `${origin}/api/v1/agent/scan`,
          executeGuardedTrade: `${origin}/api/v1/agent/execute`,
          registerBuilderCode: `${origin}/api/v1/builders`,
        },
        x402: {
          protocol: "x402-solana-v1",
          mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          symbol: "USDC",
          priceUsdc: (
            Number(process.env.X402_PRICE_USDC_ATOMIC ?? "10000") / 1_000_000
          ).toFixed(4),
          header: "X-Payment: <solana_tx_signature>",
        },
      },
      monetization: {
        model: "solana-builder-codes",
        protocolBaseFeeBps: 15,
        builderFeeBpsRange: [0, 75],
        settlementRail: "Jupiter v2 platformFeeBps (on-chain)",
      },
      security: {
        custody: "non-custodial; unsigned VersionedTransaction output only",
        allowlistedProgramsCount: Object.keys(ALLOWED_SOLANA_PROGRAMS).length,
        computeUnitPolicy: "probe_sim_1400k_then_1.35x_buffered_floor_1.2x",
      },
      capabilities: [
        "24/7-rwa-perp-parity-scan",
        "solana-pool-dislocation-scan",
        "token-2022-scaled-ui-amount-decode",
        "ed25519-onchain-price-attestation",
        "guarded-atomic-solana-tx-compose",
        "builder-code-fee-split-routing",
      ],
    },
    {
      headers: {
        "Cache-Control": "public, max-age=60",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}
