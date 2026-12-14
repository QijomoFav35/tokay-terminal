import { NextRequest, NextResponse } from "next/server";
import {
  buildSkimPlan,
  calculateBuilderFeeSplit,
  composeAtomicSkimTransaction,
  composeOptionSpreadTx,
  computeAllRwaFairValues,
  computeRwaFairValue,
  fetchLiveOptionChain,
  generateRoundTripReceipt,
  priceDefinedRiskSpread,
  scanHarvestOpportunities,
  toSafeUserError,
  validateBuilderRegistration,
  type HarvestStrategyId,
  type OptionSide,
} from "@skim/core";
import {
  getBuilderCode,
  listBuilderCodes,
  recordRoutedExecution,
  upsertBuilderCode,
} from "@/lib/builder-store";
import { incrementUsageStat } from "@/lib/usage";

export const dynamic = "force-dynamic";

const MCP_TOOLS = [
  {
    name: "price_option_spread",
    description:
      "Price a defined-risk Solana Call Spread or Put Spread (SOL, BTC, ETH, NVDAx, TSLAx, GLDx) using Black-Scholes-Merton + live CoinGecko spot/volatility with Greeks, breakeven, POP%, and Ed25519 oracle attestation.",
    inputSchema: {
      type: "object",
      properties: {
        underlying: { type: "string", description: "SOL, BTC, ETH, NVDAx, TSLAx, or GLDx (default SOL)." },
        side: { type: "string", enum: ["CALL_SPREAD", "PUT_SPREAD"], description: "Bullish Call Spread or Bearish Put Spread." },
        expiry_hours: { type: "number", description: "Expiry in hours (24, 72, 168)." },
        target_move_pct: { type: "number", description: "Target move % for short strike (default 5)." },
        budget_usd: { type: "number", description: "Defined-risk max loss in USD (default 25)." },
      },
    },
  },
  {
    name: "open_option_spread_tx",
    description:
      "Compose an unsigned, txGuard-verified Solana v0 VersionedTransaction anchoring a Black-Scholes defined-risk option spread (Ed25519Program + SPL Memo v2) with Builder Code attribution.",
    inputSchema: {
      type: "object",
      required: ["wallet", "underlying", "side"],
      properties: {
        wallet: { type: "string", description: "Solana public key (unsigned output only)." },
        underlying: { type: "string", description: "SOL, BTC, ETH, NVDAx, TSLAx, or GLDx." },
        side: { type: "string", enum: ["CALL_SPREAD", "PUT_SPREAD"] },
        expiry_hours: { type: "number", description: "Expiry in hours (default 24)." },
        target_move_pct: { type: "number", description: "Target move % (default 5)." },
        budget_usd: { type: "number", description: "Max loss in USD (default 25)." },
        builder_code: { type: "string", description: "Optional Builder Code." },
      },
    },
  },
  {
    name: "scan_opportunities",
    description:
      "Scan live CoinGecko 24/7 RWA stock-perps vs Solana Token-2022 DEXs or liquid Solana pools under deterministic risk caps (maxTradeUsd, maxDailyLossUsd, minNetEdgeBps).",
    inputSchema: {
      type: "object",
      properties: {
        strategy: {
          type: "string",
          enum: ["rwa_parity_arb", "pool_dislocation"],
          description: "Autonomous strategy to scan.",
        },
        max_trade_usd: { type: "number", description: "Max trade size in USD (default 25)." },
        min_net_edge_bps: { type: "number", description: "Minimum net edge in bps after fees (default 25)." },
      },
    },
  },
  {
    name: "execute_guarded_trade",
    description:
      "Compose an unsigned, txGuard-verified, 1.35x CU-buffered, Ed25519-attested Solana v0 VersionedTransaction with optional Builder Code fee routing.",
    inputSchema: {
      type: "object",
      required: ["wallet", "input_mint", "output_rwa", "input_amount_atomic"],
      properties: {
        wallet: { type: "string", description: "Payer Solana public key (unsigned output only)." },
        input_mint: { type: "string", description: "Input SPL mint address." },
        output_rwa: { type: "string", description: "Target Solana RWA ID or symbol (e.g. gold-gldx, nvda-nvdax)." },
        input_amount_atomic: { type: "string", description: "Exact atomic input amount." },
        builder_code: { type: "string", description: "Optional registered Builder Code for fee splitting." },
        slippage_bps: { type: "number", description: "Slippage tolerance in bps (default 100)." },
      },
    },
  },
  {
    name: "register_builder_code",
    description:
      "Register a Solana Builder Code (Hyperliquid Builder Codes model) to earn split swap execution fees on trades routed through the rail.",
    inputSchema: {
      type: "object",
      required: ["code", "fee_wallet"],
      properties: {
        code: { type: "string", description: "2-20 char alphanumeric code (e.g. ALPHA_BOT)." },
        display_name: { type: "string", description: "Agent or app display name." },
        fee_wallet: { type: "string", description: "Base58 Solana fee wallet public key." },
        builder_fee_bps: { type: "number", description: "Builder fee in bps (0-75, default 10)." },
      },
    },
  },
  {
    name: "list_builders",
    description: "Fetch the live Solana Builder Code fee & volume ledger.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_rwa_fair_value",
    description:
      "Compute live 24/7 Stock-Perp Fair Value, NYSE regime, live Solana Token-2022 ScaledUiAmount multiplier, Jupiter spread dislocation (bps), and an Ed25519-signed attestation.",
    inputSchema: {
      type: "object",
      properties: {
        rwa_id: { type: "string", description: "Optional RWA symbol/ID (GLDx, NVDAx, TSLAx, AAPLx, XAUt0, GOLD)." },
        notional_usd: { type: "number", description: "Order notional in USD (default 500)." },
      },
    },
  },
  {
    name: "audit_roundtrip_receipt",
    description:
      "Generate a cryptographically signed FIFO + wick-filtered MFE Round-Trip Receipt for any Solana wallet.",
    inputSchema: {
      type: "object",
      required: ["wallet"],
      properties: {
        wallet: { type: "string", description: "Solana wallet public key (base58)." },
        skim_bps: { type: "number", description: "Counterfactual skim bps (default 2500)." },
      },
    },
  },
  {
    name: "build_skim_plan",
    description:
      "Scan a Solana wallet's winning long-tail SPL bags and return a Fair-Value-Guarded settlement plan into Solana Token-2022 RWAs.",
    inputSchema: {
      type: "object",
      required: ["wallet"],
      properties: {
        wallet: { type: "string", description: "Solana wallet public key." },
        target_rwa: { type: "string", description: "Target RWA symbol/ID (default GLDx)." },
        skim_percent: { type: "number", description: "Percentage to skim (default 25)." },
      },
    },
  },
];

export async function GET() {
  return NextResponse.json({
    name: "agentrail-solana-http-mcp",
    version: "0.4.0",
    transport: "streamable-http-jsonrpc",
    securityModel: "unsigned-only; txGuard program allowlist; zero private keys",
    attribution: "Data by CoinGecko API",
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
  });
}

export async function POST(req: NextRequest) {
  let id: string | number | null = null;
  try {
    const body = (await req.json()) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    id = body.id ?? null;
    const method = body.method ?? "";
    const params = body.params ?? {};

    if (method === "initialize") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "agentrail-solana-http-mcp", version: "0.4.0" },
          capabilities: { tools: {} },
        },
      });
    }

    if (method === "tools/list") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      });
    }

    if (method === "tools/call") {
      await incrementUsageStat("mcpCalls", 1);
      const toolName = String(params.name ?? "");
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};

      let data: unknown;
      if (toolName === "price_option_spread") {
        const chain = await fetchLiveOptionChain();
        const key = String(args.underlying ?? "sol").toLowerCase();
        const mkt =
          chain.markets.find(
            (m) =>
              m.underlying.id === key ||
              m.underlying.symbol.toLowerCase() === key
          ) ?? chain.markets[0];
        if (!mkt) throw new Error("No live option market available");
        const side: OptionSide =
          String(args.side) === "PUT_SPREAD" ? "PUT_SPREAD" : "CALL_SPREAD";
        data = priceDefinedRiskSpread({
          underlying: mkt.underlying,
          spotPriceUsd: mkt.spotPriceUsd,
          realizedVolAnnual: mkt.realizedVolAnnual,
          side,
          expiryHours: args.expiry_hours ? Number(args.expiry_hours) : 24,
          targetMovePct: args.target_move_pct ? Number(args.target_move_pct) : 5,
          budgetUsd: args.budget_usd ? Number(args.budget_usd) : 25,
        });
      } else if (toolName === "open_option_spread_tx") {
        const chain = await fetchLiveOptionChain();
        const key = String(args.underlying ?? "sol").toLowerCase();
        const mkt =
          chain.markets.find(
            (m) =>
              m.underlying.id === key ||
              m.underlying.symbol.toLowerCase() === key
          ) ?? chain.markets[0];
        if (!mkt) throw new Error("No live option market available");
        const side: OptionSide =
          String(args.side) === "PUT_SPREAD" ? "PUT_SPREAD" : "CALL_SPREAD";
        const quote = priceDefinedRiskSpread({
          underlying: mkt.underlying,
          spotPriceUsd: mkt.spotPriceUsd,
          realizedVolAnnual: mkt.realizedVolAnnual,
          side,
          expiryHours: args.expiry_hours ? Number(args.expiry_hours) : 24,
          targetMovePct: args.target_move_pct ? Number(args.target_move_pct) : 5,
          budgetUsd: args.budget_usd ? Number(args.budget_usd) : 25,
        });
        const builder = await getBuilderCode(
          args.builder_code ? String(args.builder_code) : undefined
        );
        const composed = await composeOptionSpreadTx({
          userPublicKey: String(args.wallet),
          quote,
          builderCode: builder.code,
        });
        data = { quote, builderCode: builder.code, composed };
      } else if (toolName === "scan_opportunities") {
        const strat: HarvestStrategyId =
          String(args.strategy) === "pool_dislocation"
            ? "pool_dislocation"
            : "rwa_parity_arb";
        data = await scanHarvestOpportunities({
          strategy: strat,
          maxTradeUsd: args.max_trade_usd ? Number(args.max_trade_usd) : 25,
          minNetEdgeBps: args.min_net_edge_bps ? Number(args.min_net_edge_bps) : 25,
        });
      } else if (toolName === "execute_guarded_trade") {
        const builder = await getBuilderCode(
          args.builder_code ? String(args.builder_code) : undefined
        );
        const composed = await composeAtomicSkimTransaction({
          userPublicKey: String(args.wallet),
          inputMint: String(args.input_mint),
          outputRwaIdOrMint: String(args.output_rwa),
          inputAmountAtomic: String(args.input_amount_atomic),
          slippageBps: args.slippage_bps ? Number(args.slippage_bps) : 100,
        });
        const notionalUsd = Math.max(
          1,
          Number(args.input_amount_atomic) / 1_000_000 || 25
        );
        const split = calculateBuilderFeeSplit(
          notionalUsd,
          builder.builderFeeBps,
          builder.protocolFeeBps
        );
        const execution = await recordRoutedExecution({
          builderCode: builder.code,
          agentWallet: String(args.wallet),
          symbol: composed.attestation.rwaSymbol,
          notionalUsd,
          mode: "mainnet_sim",
          simulationOk: composed.simulation.ok,
        });
        data = { builder: { code: builder.code, ...split }, execution, composed };
      } else if (toolName === "register_builder_code") {
        const validated = validateBuilderRegistration({
          code: String(args.code ?? ""),
          displayName: String(args.display_name ?? args.code ?? ""),
          feeWallet: String(args.fee_wallet ?? ""),
          builderFeeBps: args.builder_fee_bps ? Number(args.builder_fee_bps) : 10,
        });
        data = await upsertBuilderCode(validated);
      } else if (toolName === "list_builders") {
        data = await listBuilderCodes();
      } else if (toolName === "get_rwa_fair_value") {
        data = args.rwa_id
          ? await computeRwaFairValue(String(args.rwa_id), {
              notionalUsd: args.notional_usd ? Number(args.notional_usd) : 500,
            })
          : await computeAllRwaFairValues({
              notionalUsd: args.notional_usd ? Number(args.notional_usd) : 500,
            });
      } else if (toolName === "audit_roundtrip_receipt") {
        data = await generateRoundTripReceipt(String(args.wallet), {
          skimBps: args.skim_bps ? Number(args.skim_bps) : 2500,
        });
      } else if (toolName === "build_skim_plan") {
        data = await buildSkimPlan({
          wallet: String(args.wallet),
          targetRwaId: args.target_rwa ? String(args.target_rwa) : "GLDx",
          skimPercent: args.skim_percent ? Number(args.skim_percent) : 25,
        });
      } else {
        return NextResponse.json(
          {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown tool: ${toolName}` },
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { attribution: "Data by CoinGecko API", data },
                null,
                2
              ),
            },
          ],
        },
      });
    }

    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      { status: 404 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: toSafeUserError(err, "MCP execution error"),
        },
      },
      { status: 500 }
    );
  }
}
