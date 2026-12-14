#!/usr/bin/env node
/**
 * SKIM Protocol — Model Context Protocol (MCP) Server (JSON-RPC 2.0 over stdio)
 * Exposes Solana 24/7 Perp Fair-Value Attestations, Round-Trip Receipts,
 * and Atomic VersionedTransaction Composition to autonomous AI agents.
 */
import * as readline from "node:readline";
import {
  buildSkimPlan,
  composeAtomicSkimTransaction,
  computeAllRwaFairValues,
  computeRwaFairValue,
  generateRoundTripReceipt,
} from "@skim/core";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "get_rwa_fair_value",
    description:
      "Compute live 24/7 Stock-Perp Fair Value, Wall Street market regime, Token-2022 ScaledUiAmount split multiplier, Solana DEX spread dislocation (bps), and an Ed25519-signed oracle attestation powered by CoinGecko API.",
    inputSchema: {
      type: "object",
      properties: {
        rwa_id: {
          type: "string",
          description:
            "Optional RWA ID/symbol (e.g. GLDx, NVDAx, TSLAx, AAPLx, XAUt0, GOLD). Omit to fetch all supported Solana RWAs.",
        },
        notional_usd: {
          type: "number",
          description: "Order size in USD to check effective Jupiter slippage (default 500).",
        },
      },
    },
  },
  {
    name: "audit_roundtrip_receipt",
    description:
      "Generate a cryptographically signed FIFO + liquidity-filtered MFE Round-Trip Receipt for any Solana wallet using CoinGecko Solana Wallet API & RWA historical charts.",
    inputSchema: {
      type: "object",
      required: ["wallet"],
      properties: {
        wallet: { type: "string", description: "Solana wallet public key (base58)." },
        skim_bps: {
          type: "number",
          description: "Counterfactual profit-skim percentage in bps (default 2500 = 25%).",
        },
      },
    },
  },
  {
    name: "build_skim_plan",
    description:
      "Scan a Solana wallet's winning long-tail positions and generate a Fair-Value-Guarded profit-skim plan into Solana Tokenized RWAs.",
    inputSchema: {
      type: "object",
      required: ["wallet"],
      properties: {
        wallet: { type: "string", description: "Solana wallet public key." },
        target_rwa: {
          type: "string",
          description: "Target Solana RWA symbol/ID (default GLDx).",
        },
        skim_percent: {
          type: "number",
          description: "Percentage of green bag / profit to skim (default 25).",
        },
      },
    },
  },
  {
    name: "compose_atomic_skim_tx",
    description:
      "Compose an atomic Solana VersionedTransaction combining ComputeBudget, Ed25519Program CoinGecko Fair-Value verification, Jupiter composable swap instructions, and an on-chain SPL Memo receipt.",
    inputSchema: {
      type: "object",
      required: ["wallet", "input_mint", "output_rwa", "input_amount_atomic"],
      properties: {
        wallet: { type: "string", description: "Payer Solana wallet public key." },
        input_mint: { type: "string", description: "Input SPL token mint address." },
        output_rwa: { type: "string", description: "Target Solana RWA symbol or mint (e.g. GLDx, NVDAx)." },
        input_amount_atomic: { type: "string", description: "Raw atomic integer input amount." },
        slippage_bps: { type: "number", description: "Max slippage bps (default 100)." },
      },
    },
  },
];

function send(msg: Record<string, unknown>) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleRequest(req: JsonRpcRequest) {
  const { id, method, params } = req;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "skim-protocol-mcp", version: "0.1.0" },
        capabilities: { tools: {} },
      },
    });
    return;
  }

  if (method === "notifications/initialized") {
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    const toolName = String(params?.name ?? "");
    const args = (params?.arguments as Record<string, unknown> | undefined) ?? {};
    try {
      let payload: unknown;
      if (toolName === "get_rwa_fair_value") {
        payload = args.rwa_id
          ? await computeRwaFairValue(String(args.rwa_id), {
              notionalUsd: args.notional_usd ? Number(args.notional_usd) : 500,
            })
          : await computeAllRwaFairValues({
              notionalUsd: args.notional_usd ? Number(args.notional_usd) : 500,
            });
      } else if (toolName === "audit_roundtrip_receipt") {
        payload = await generateRoundTripReceipt(String(args.wallet), {
          skimBps: args.skim_bps ? Number(args.skim_bps) : 2500,
        });
      } else if (toolName === "build_skim_plan") {
        payload = await buildSkimPlan({
          wallet: String(args.wallet),
          targetRwaId: args.target_rwa ? String(args.target_rwa) : "GLDx",
          skimPercent: args.skim_percent ? Number(args.skim_percent) : 25,
        });
      } else if (toolName === "compose_atomic_skim_tx") {
        payload = await composeAtomicSkimTransaction({
          userPublicKey: String(args.wallet),
          inputMint: String(args.input_mint),
          outputRwaIdOrMint: String(args.output_rwa),
          inputAmountAtomic: String(args.input_amount_atomic),
          slippageBps: args.slippage_bps ? Number(args.slippage_bps) : 100,
        });
      } else {
        throw new Error(`Unknown MCP tool: ${toolName}`);
      }

      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { attribution: "Data by CoinGecko API", data: payload },
                null,
                2
              ),
            },
          ],
        },
      });
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : String(err),
            },
          ],
        },
      });
    }
    return;
  }

  if (id !== undefined && id !== null) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed) as JsonRpcRequest;
    void handleRequest(req);
  } catch {
    // Ignore malformed lines
  }
});
