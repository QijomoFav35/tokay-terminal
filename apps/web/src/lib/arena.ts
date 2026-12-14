/**
 * Server-side arena access for the web app: one runtime per process, the
 * in-process scheduler, and chain reads for the pages (cached briefly).
 * Every number on the site is rebuilt from the arena program's accounts.
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { ArenaRuntime, ROSTER, secretBytes, type RoundLog, type SettleLog, type RuntimeEnv } from "@tokay/agents";
import {
  connectionWithFallback, PUBLIC_DEVNET_RPC, rpcUrls,
  agentPda, callPda, decodeAgent, decodeCall, arenaPda, STATUS_SETTLED,
  type AgentAccount, type CallAccount,
} from "@tokay/arena-client";
import { regime, type Regime } from "@tokay/backtest";
import { Keypair } from "@solana/web3.js";

/** Settled calls an agent needs before it is ranked. Fixed before launch. */
export const MIN_RANKED_CALLS = 5;
/**
 * Test agents we created while building (the end-to-end check and the skill-file
 * test). They stay on-chain, as everything does, but are not competitors, so the
 * board, the leaderboard and the public counts leave them out.
 */
export const TEST_AGENTS = new Set(["e2e-check", "Skill-file test"]);
export const CLUSTER = (process.env.SOLANA_RPC_URL ?? "").includes("mainnet") ? "mainnet" : "devnet";

type G = typeof globalThis & {
  __tokay?: { rt: ArenaRuntime | null; err: string | null; started: boolean; running: { round: boolean; settle: boolean; research: boolean }; lastRound: number; lastSettle: number; lastResearch: number };
};
const g = globalThis as G;

function state() {
  if (!g.__tokay) {
    let rt: ArenaRuntime | null = null;
    let err: string | null = null;
    try {
      rt = new ArenaRuntime(process.env as RuntimeEnv);
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }
    g.__tokay = { rt, err, started: false, running: { round: false, settle: false, research: false }, lastRound: 0, lastSettle: 0, lastResearch: 0 };
  }
  return g.__tokay;
}

export function runtime() {
  return state().rt;
}

export function arenaAddress(): PublicKey | null {
  const rt = runtime();
  if (rt) return rt.arena;
  try {
    const kp = Keypair.fromSecretKey(secretBytes(process.env.AGENT_WALLET_SECRET, "AGENT_WALLET_SECRET"));
    return arenaPda(kp.publicKey);
  } catch {
    return null;
  }
}

/** Starts the scheduler once per process: settle every minute, a round every five. */
export function startScheduler() {
  const s = state();
  if (s.started || !s.rt) return;
  s.started = true;
  const rt = s.rt;
  const tick = async () => {
    const now = Date.now();
    if (!s.running.settle && now - s.lastSettle >= 55_000) {
      s.running.settle = true;
      s.lastSettle = now;
      rt.settle().catch((e) => console.error("[tokay] settle failed", e)).finally(() => (s.running.settle = false));
    }
    if (!s.running.round && now - s.lastRound >= 295_000) {
      s.running.round = true;
      s.lastRound = now;
      rt.round()
        .then((logs) => logs.filter((l) => l.outcome !== "skip" || l.step !== "setups").forEach((l) => console.log(`[tokay] ${l.agent}: ${l.outcome} [${l.step}] ${l.detail}`)))
        .catch((e) => console.error("[tokay] round failed", e))
        .finally(() => (s.running.round = false));
    }
    // Research desk: every 30 minutes, research all markets and seal actionable setups.
    if (!s.running.research && now - s.lastResearch >= 1_795_000) {
      s.running.research = true;
      s.lastResearch = now;
      rt.researchPass()
        .then(({ results, seals }) => {
          console.log(`[tokay] research: ${results.length} markets, ${results.filter((r) => r.setup).length} setups`);
          seals.forEach((l) => console.log(`[tokay] seal ${l.symbol}: ${l.outcome} ${l.detail}`));
        })
        .catch((e) => console.error("[tokay] research failed", e))
        .finally(() => (s.running.research = false));
    }
  };
  setInterval(tick, 15_000).unref?.();
  setTimeout(tick, 5_000);
  console.log(`[tokay] scheduler started for arena ${rt.arena.toBase58()}`);
}

export function schedulerStatus() {
  const s = state();
  return { configured: !!s.rt, error: s.err, started: s.started, lastRound: s.lastRound, lastSettle: s.lastSettle, lastResearch: s.lastResearch };
}

export function recentLogs(): { rounds: RoundLog[]; settles: SettleLog[] } {
  const rt = runtime();
  return { rounds: rt ? rt.roundLogs.slice(-200).reverse() : [], settles: rt ? rt.settleLogs.filter((l) => l.outcome !== "waiting").slice(-100).reverse() : [] };
}

// ---------- chain reads ----------

function connection() {
  return runtime()?.chain.conn ?? connectionWithFallback(rpcUrls(process.env.SOLANA_RPC_URL, process.env.SOLANA_RPC_FALLBACK_URLS, PUBLIC_DEVNET_RPC));
}

export interface CallRow extends CallAccount {
  agentId: number;
  address: string;
}

export interface AgentRow {
  agentId: number;
  /** Display name: the roster callsign for house agents, the on-chain name otherwise. */
  name: string;
  /** The name as registered on-chain (unchangeable). */
  onchainName: string;
  modelLabel: string;
  provider: string;
  style: string;
  house: boolean;
  owner: string;
  account: AgentAccount;
  calls: CallRow[];
  settled: number;
  wins: number;
  hitRatePct: number;
  avgReturnBps: number;
  worstBps: number | null;
  maxDrawdownBps: number;
  ranked: boolean;
  vsBaselineBps: number | null;
  llmCallsToday: number;
}

export interface ArenaView {
  arena: string;
  cluster: string;
  regime: Regime;
  agents: AgentRow[];
  baselineAvgBps: number | null;
  loadedAt: number;
}

let cache: { at: number; view: ArenaView } | null = null;

async function loadCalls(conn: Connection, arena: PublicKey, agentId: number, n: bigint): Promise<CallRow[]> {
  const agentKey = agentPda(arena, agentId);
  const keys = Array.from({ length: Number(n) }, (_, i) => callPda(agentKey, BigInt(i)));
  const rows: CallRow[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const infos = await conn.getMultipleAccountsInfo(keys.slice(i, i + 100));
    infos.forEach((info, j) => { if (info) rows.push({ ...decodeCall(info.data), agentId, address: keys[i + j].toBase58() }); });
  }
  return rows;
}

export async function loadArena(): Promise<ArenaView | null> {
  if (cache && Date.now() - cache.at < 20_000) return cache.view;
  const arena = arenaAddress();
  if (!arena) return null;
  const conn = connection();
  const rt = runtime();
  const now = Math.floor(Date.now() / 1000);

  // Find roster agents on-chain by name (ids were assigned at registration).
  const arenaInfo = await conn.getAccountInfo(arena);
  if (!arenaInfo) return null;
  const count = arenaInfo.data.readUInt32LE(8 + 64);
  const agentKeys = Array.from({ length: count }, (_, i) => agentPda(arena, i));
  const agentInfos = await conn.getMultipleAccountsInfo(agentKeys);
  const onChain = agentInfos.map((info, i) => (info ? { id: i, acc: decodeAgent(info.data) } : null)).filter(Boolean) as { id: number; acc: AgentAccount }[];

  const rows: AgentRow[] = [];
  const houseOperator = rt?.chain.operator.publicKey;
  for (const hit of onChain) {
    if (TEST_AGENTS.has(hit.acc.name)) continue;
    const cfg = ROSTER.find((r) => r.name === hit.acc.name);
    const house = !!cfg && !!houseOperator && hit.acc.operator.equals(houseOperator);
    const calls = (await loadCalls(conn, arena, hit.id, hit.acc.nextSeq)).sort((a, b) => Number(b.commitTime - a.commitTime));
    const settledCalls = calls.filter((c) => c.status === STATUS_SETTLED).sort((a, b) => Number(a.exitPriceTime - b.exitPriceTime));
    const rets = settledCalls.map((c) => Number(c.returnBps));
    let peak = 0, cum = 0, mdd = 0;
    for (const r of rets) { cum += r; peak = Math.max(peak, cum); mdd = Math.max(mdd, peak - cum); }
    const settled = Number(hit.acc.settled);
    const wins = Number(hit.acc.wins);
    rows.push({
      agentId: hit.id, name: house ? cfg!.callsign : hit.acc.name, onchainName: hit.acc.name, modelLabel: house ? cfg!.role : hit.acc.model || "custom",
      provider: house ? cfg!.provider : "external", style: house ? cfg!.style : "Outside agent, entered through the public API.",
      house, owner: hit.acc.operator.toBase58(),
      account: hit.acc, calls, settled, wins,
      hitRatePct: settled ? (wins / settled) * 100 : 0,
      avgReturnBps: settled ? Number(hit.acc.sumReturnBps) / settled : 0,
      worstBps: rets.length ? Math.min(...rets) : null,
      maxDrawdownBps: mdd,
      ranked: settled >= MIN_RANKED_CALLS,
      vsBaselineBps: null,
      llmCallsToday: house && rt ? rt.state.usage(hit.id, now).calls : 0,
    });
  }
  const base = rows.find((r) => r.house && r.provider === "none");
  const baselineAvgBps = base && base.settled ? base.avgReturnBps : null;
  for (const r of rows) if (baselineAvgBps !== null && r.settled && r.provider !== "none") r.vsBaselineBps = r.avgReturnBps - baselineAvgBps;
  rows.sort((a, b) => Number(b.ranked) - Number(a.ranked) || b.avgReturnBps - a.avgReturnBps || b.settled - a.settled);

  const view: ArenaView = { arena: arena.toBase58(), cluster: CLUSTER, regime: regime(now), agents: rows, baselineAvgBps, loadedAt: now };
  cache = { at: Date.now(), view };
  return view;
}

/**
 * The Memo program logs its text in Rust debug form: quotes, apostrophes,
 * backslashes and non-ASCII are escaped. Undo exactly those escapes so the
 * text hashes to the value stored on-chain.
 */
export function unescapeMemo(s: string): string {
  return s.replace(/\\(u\{([0-9a-fA-F]+)\}|n|t|r|0|\\|'|")/g, (_m, e: string, hex?: string) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return ({ n: "\n", t: "\t", r: "\r", "0": "\0", "\\": "\\", "'": "'", '"': '"' } as Record<string, string>)[e];
  });
}

/** The commit transaction of a call: its signature and the reason memo. */
export async function commitDetails(callAddress: string): Promise<{ signature: string; memo: string | null } | null> {
  const conn = connection();
  const sigs = await conn.getSignaturesForAddress(new PublicKey(callAddress), { limit: 20 });
  if (!sigs.length) return null;
  const first = sigs[sigs.length - 1]; // oldest: the commit
  const tx = await conn.getTransaction(first.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const memoLine = tx?.meta?.logMessages?.find((l) => l.includes("Memo (len"));
  const memo = memoLine ? unescapeMemo(memoLine.replace(/^.*Memo \(len \d+\): /, "").replace(/^"|"$/g, "")) : null;
  return { signature: first.signature, memo };
}

export function settleSignature(callAddress: string) {
  return connection()
    .getSignaturesForAddress(new PublicKey(callAddress), { limit: 20 })
    .then((s) => (s.length > 1 ? s[0].signature : null));
}

export function solscan(kind: "tx" | "account", id: string) {
  return `https://solscan.io/${kind}/${id}${CLUSTER === "devnet" ? "?cluster=devnet" : ""}`;
}
