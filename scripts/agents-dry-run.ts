/**
 * One round for every agent with real CoinGecko data and real LLM calls, but
 * nothing is sent to Solana: commits are printed instead. Checks that each
 * model answers in the required JSON shape.
 */
import nacl from "tweetnacl";
import { PublicKey } from "@solana/web3.js";
import { signPrice, toPriceUnits } from "../packages/arena-client/src/index.ts";
import { MemoryBacktestStore } from "../packages/backtest/src/index.ts";
import {
  ROSTER, AgentState, CoinGeckoMarket, GroqClient, GeminiClient, buildSnapshot, runAgentRound, capsFromEnv,
  type ChainPort, type AgentConfig,
} from "../packages/agents/src/index.ts";

async function main() {
  const market = new CoinGeckoMarket(process.env.COINGECKO_PRO_API_KEY ?? "");
  const now = Math.floor(Date.now() / 1000);
  const assets = [...new Set(ROSTER.flatMap((a) => a.assets))];
  const snapshot = await buildSnapshot(market, assets, now);
  console.log("snapshot:", JSON.stringify(snapshot));
  const key = nacl.sign.keyPair();
  const arena = new PublicKey("11111111111111111111111111111112");
  const chain: ChainPort = {
    now: async () => now,
    openCalls: async () => 0,
    callHorizons: async () => [],
    commit: async (p) => {
      console.log(`  [dry] would commit ${p.asset} dir=${p.direction} size=${p.sizeBps} horizon=${new Date(p.horizon * 1000).toISOString()}`);
      console.log(`  [dry] memo (${Buffer.byteLength(p.memo)} bytes): ${p.memo}`);
      return { signature: "dry-run", seq: 0n };
    },
  };
  const signer = {
    async signLatest(asset: string) {
      const p = await market.latest(asset);
      return signPrice({ arena, asset, price: toPriceUnits(p.usd), priceTime: p.time }, key.secretKey);
    },
  };
  const llm = (a: AgentConfig) =>
    a.provider === "groq" ? new GroqClient(process.env.GROQ_API_KEY ?? "", a.model)
    : a.provider === "gemini" ? new GeminiClient(process.env.GEMINI_API_KEY ?? "", a.model)
    : null;
  const deps = { market, chain, signer, store: new MemoryBacktestStore(), state: new AgentState(), caps: capsFromEnv(), llm };
  for (const a of ROSTER) {
    const r = await runAgentRound(a, snapshot, deps);
    console.log(`${a.name} (${a.modelLabel}): ${r.outcome.toUpperCase()} [${r.step}] ${r.detail}${r.tokens ? ` | ${r.tokens} tokens` : ""}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
