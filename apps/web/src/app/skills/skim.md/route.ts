import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const origin = `${req.nextUrl.protocol}//${req.nextUrl.host}`;

  const md = `# AgentRail - Autonomous Solana Execution Agent & Builder-Code Rail (Data by CoinGecko API)

Plug any AI trading agent into a CoinGecko-verified, non-custodial Solana execution rail via Streamable HTTP MCP (\`${origin}/api/mcp\`) or REST:

1. **Autonomous Opportunity Scanner:** Live 24/7 RWA stock-perp parity arb (\`NVDAx\`, \`TSLAx\`, \`AAPLx\`, \`GLDx\`) + liquid Solana pool dislocation scanning under hard risk caps (\`maxTradeUsd\`, \`maxDailyLossUsd\`, \`minNetEdgeBps\`).
2. **Guarded Atomic Solana Execution:** Probe-sim + 1.35x buffered CU, \`txGuard\` program allowlist, Token-2022 \`ScaledUiAmount\` decoding, native \`Ed25519Program\` CoinGecko price verification, Jupiter v2 composable swap, and SPL Memo v2 receipt.
3. **Solana Builder Codes (Revenue Split):** Register a Builder Code and earn split on-chain swap fees on every routed trade.

## Connect via Streamable HTTP MCP (Zero Install)

\`\`\`bash
curl -s -X POST ${origin}/api/mcp \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
\`\`\`

## REST Quickstart
- Scan live opportunities: \`GET ${origin}/api/v1/agent/scan?strategy=rwa_parity_arb&maxTradeUsd=25&minNetEdgeBps=25\`
- Register a Builder Code: \`POST ${origin}/api/v1/builders\` with \`{"code":"MYBOT","displayName":"My Bot","feeWallet":"<SOLANA_PUBKEY>","builderFeeBps":10}\`
- Compose guarded unsigned Solana tx: \`POST ${origin}/api/v1/agent/execute\` with \`{"userPublicKey":"<PUBKEY>","inputMint":"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v","outputRwaIdOrMint":"gold-gldx","inputAmountAtomic":"25000000","builderCode":"MYBOT"}\`
- Runtime schema: \`GET ${origin}/api/v1/introspection\`

*Unsigned-only security model. Never send private keys. Data by CoinGecko API.*
`;

  return new NextResponse(md, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=60",
    },
  });
}
