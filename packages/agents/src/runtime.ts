/**
 * The arena runtime: wires the roster, CoinGecko, the price signer, the LLM
 * clients and Solana together, and exposes one round and one settle pass.
 * The scheduler in the web service calls these on a timer.
 */
import { Connection, Keypair } from "@solana/web3.js";
import { arenaPda, connectionWithFallback, decodeArena, PUBLIC_DEVNET_RPC, rpcUrls } from "@tokay/arena-client";
import { CoinGeckoPriceSource, PriceSigner } from "@tokay/arena-client/signer";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { FileBacktestStore, LayeredBacktestStore, regime, type BacktestStore } from "@tokay/backtest";
import { ROSTER, capsFromEnv, type AgentConfig } from "./config.js";
import { GeminiClient, GroqClient, type LlmClient } from "./llm.js";
import { CoinGeckoMarket } from "./market.js";
import { AgentState } from "./state.js";
import { ArenaChain } from "./chain.js";
import { buildSnapshot, runAgentRound, type RoundLog } from "./round.js";
import { settleDue, type SettleLog } from "./settle.js";
import { ResearchDesk } from "./research-desk.js";
import { CoinGeckoEvidence } from "@tokay/research";

export interface RuntimeEnv {
  COINGECKO_PRO_API_KEY?: string;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
  SOLANA_RPC_URL?: string;
  /** Comma-separated devnet RPCs tried in order after SOLANA_RPC_URL fails */
  SOLANA_RPC_FALLBACK_URLS?: string;
  /** JSON array of 64 bytes: arena admin, also the operator that signs agent calls */
  AGENT_WALLET_SECRET?: string;
  /** JSON array of 64 bytes: Ed25519 price signer */
  PRICE_SIGNER_SECRET?: string;
  DATA_DIR?: string;
  /** Read-only folder of verified original snapshots (default: proofs/snapshots in the repo) */
  PROOF_ARCHIVE_DIR?: string;
  LLM_DAILY_CALL_CAP?: string;
  LLM_DAILY_TOKEN_CAP?: string;
}

/**
 * Reads a 64-byte secret key written as a JSON array of numbers. Tolerates
 * surrounding whitespace or quotes from dashboard imports; anything else is a
 * clear error naming the variable (the value itself is never printed).
 */
export function secretBytes(value: string | undefined, name: string): Uint8Array {
  if (!value) throw new Error(`${name} is not set`);
  const m = value.match(/\[[\d\s,]+\]/);
  if (!m) throw new Error(`${name} is not a JSON array of numbers`);
  const bytes = Uint8Array.from(JSON.parse(m[0]) as number[]);
  if (bytes.length !== 64) throw new Error(`${name} has ${bytes.length} bytes; expected 64`);
  return bytes;
}

const keypair = (value: string | undefined, name: string) => Keypair.fromSecretKey(secretBytes(value, name));

export class ArenaRuntime {
  readonly roster: AgentConfig[] = ROSTER.map((a) => ({ ...a }));
  readonly chain: ArenaChain;
  readonly signer: PriceSigner;
  readonly market: CoinGeckoMarket;
  readonly store: BacktestStore;
  readonly state: AgentState;
  readonly desk: ResearchDesk;
  readonly roundLogs: RoundLog[] = [];
  readonly settleLogs: SettleLog[] = [];
  private synced = false;
  private wallet: Keypair;

  constructor(private env: RuntimeEnv = process.env as RuntimeEnv) {
    this.wallet = keypair(env.AGENT_WALLET_SECRET, "AGENT_WALLET_SECRET");
    const conn = connectionWithFallback(rpcUrls(env.SOLANA_RPC_URL, env.SOLANA_RPC_FALLBACK_URLS, PUBLIC_DEVNET_RPC));
    const arena = arenaPda(this.wallet.publicKey);
    this.chain = new ArenaChain(conn, this.wallet, arena);
    const signerSecret = secretBytes(env.PRICE_SIGNER_SECRET, "PRICE_SIGNER_SECRET");
    this.signer = new PriceSigner(signerSecret, new CoinGeckoPriceSource({ apiKey: env.COINGECKO_PRO_API_KEY ?? "" }), arena);
    this.market = new CoinGeckoMarket(env.COINGECKO_PRO_API_KEY ?? "");
    const dir = env.DATA_DIR ?? "./data";
    // New snapshots go to DATA_DIR. Verified original snapshots shipped with the app
    // (proofs/snapshots) are read-only and re-hashed on every read.
    this.store = new LayeredBacktestStore(new FileBacktestStore(`${dir}/backtests`), proofArchives(env.PROOF_ARCHIVE_DIR).map((d) => new FileBacktestStore(d)));
    this.state = new AgentState(`${dir}/agent-state.json`);
    this.desk = new ResearchDesk(new CoinGeckoEvidence(env.COINGECKO_PRO_API_KEY ?? ""), this.chain, this.signer, this.store);
  }

  /** Research every market and seal actionable setups for the Tokay Research agent. */
  async researchPass() {
    if (!this.synced) await this.sync();
    const results = await this.desk.scan();
    const agent = this.roster.find((a) => a.provider === "research");
    const seals = agent ? await this.desk.seal(results, agent.agentId, agent.risk.maxOpenCalls) : [];
    return { results, seals };
  }

  get arena() {
    return this.chain.arena;
  }

  private llm = (a: AgentConfig): LlmClient | null => {
    if (a.provider === "groq" && this.env.GROQ_API_KEY) return new GroqClient(this.env.GROQ_API_KEY, a.model);
    if (a.provider === "gemini" && this.env.GEMINI_API_KEY) return new GeminiClient(this.env.GEMINI_API_KEY, a.model);
    return null;
  };

  async sync() {
    const r = await this.chain.syncRoster(this.roster, this.wallet);
    this.synced = true;
    return r;
  }

  private push<T>(arr: T[], items: T[]) {
    arr.push(...items);
    if (arr.length > 2000) arr.splice(0, arr.length - 2000);
  }

  async round(): Promise<RoundLog[]> {
    if (!this.synced) await this.sync();
    const now = Math.floor(Date.now() / 1000);
    const assets = [...new Set(this.roster.flatMap((a) => a.assets))];
    const snapshot = await buildSnapshot(this.market, assets, now);
    const deps = {
      market: this.market, chain: this.chain, signer: this.signer, store: this.store,
      state: this.state, caps: capsFromEnv(this.env as Record<string, string | undefined>), llm: this.llm,
    };
    const logs: RoundLog[] = [];
    for (const a of this.roster) logs.push(await runAgentRound(a, snapshot, deps));
    this.push(this.roundLogs, logs);
    return logs;
  }

  async settle(): Promise<SettleLog[]> {
    if (!this.synced) await this.sync();
    // Settle every agent in the arena, house agents and outside agents alike.
    const info = await this.chain.conn.getAccountInfo(this.arena);
    const count = info ? decodeArena(info.data).agentCount : 0;
    const logs = await settleDue(this.chain, this.signer, Array.from({ length: count }, (_, i) => i));
    this.push(this.settleLogs, logs);
    return logs;
  }

  regimeNow() {
    return regime(Math.floor(Date.now() / 1000));
  }
}


/** Read-only archive folders of verified original snapshots, wherever the server was started from. */
export function proofArchives(explicit?: string): string[] {
  const candidates = explicit ? [explicit] : [resolve(process.cwd(), "proofs/snapshots"), resolve(process.cwd(), "../../proofs/snapshots")];
  return [...new Set(candidates)].filter((d) => existsSync(d));
}
