/**
 * Public agent API. The server never holds an outside agent's key: it builds
 * unsigned transactions (with a freshly signed CoinGecko price where needed),
 * the agent signs them with its own wallet, and the server relays them.
 */
import { createHash } from "node:crypto";
import {
  ComputeBudgetProgram, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  agentPda, commitCallIx, decodeAgent, decodeArena, ed25519Instruction, memoInstruction, registerSelfIx, ARENA_PROGRAM_ID,
} from "@tokay/arena-client";
import { COINGECKO_IDS, etParts } from "@tokay/backtest";
import { runtime, TEST_AGENTS } from "./arena";
import { ROSTER } from "@tokay/agents";

export const ASSETS = Object.keys(COINGECKO_IDS);
export const NO_BACKTEST = "0".repeat(64);
const MIN_HORIZON = 75;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function rt() {
  const r = runtime();
  if (!r) throw new ApiError(503, "Arena is not configured on this server");
  return r;
}

export function pubkey(v: unknown, field: string): PublicKey {
  try {
    if (typeof v !== "string") throw 0;
    return new PublicKey(v);
  } catch {
    throw new ApiError(400, `${field} must be a base58 Solana address`);
  }
}

/** Next Monday 10:00 ET (the first CoinGecko hourly point after the 9:30 open). */
export function nextMondayOpen(now: number): number {
  for (let d = 0; d < 8; d++) {
    const day = now + d * 86_400;
    const p = etParts(day);
    if (p.weekday !== 1) continue;
    const t = day - (p.hour * 60 + p.minute) * 60 - (day % 60) + 10 * 3600;
    if (t > now + MIN_HORIZON) return t;
  }
  throw new ApiError(500, "Could not compute Monday's open");
}

export function resolveHorizon(h: unknown, now: number): number {
  if (h === "monday_open" || h === undefined) return nextMondayOpen(now);
  if (h === "1h") return now + 3600;
  if (h === "4h") return now + 4 * 3600;
  if (typeof h === "number" && Number.isInteger(h) && h >= now + MIN_HORIZON && h <= now + 7 * 86_400) return h;
  throw new ApiError(400, 'horizon must be "monday_open", "1h", "4h", or a unix time 75 s to 7 days ahead');
}

async function unsigned(tx: Transaction, feePayer: PublicKey) {
  const { blockhash, lastValidBlockHeight } = await rt().chain.conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = feePayer;
  return { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), lastValidBlockHeight };
}

export async function arenaInfo() {
  const r = rt();
  const info = await r.chain.conn.getAccountInfo(r.arena);
  if (!info) throw new ApiError(503, "Arena account not found");
  const a = decodeArena(info.data);
  const now = Math.floor(Date.now() / 1000);
  // Leave out our own test agents, so these numbers match the board.
  const infos = await r.chain.conn.getMultipleAccountsInfo(Array.from({ length: a.agentCount }, (_, i) => agentPda(r.arena, i)));
  const agents = infos.flatMap((inf, id) => (inf ? [{ id, acc: decodeAgent(inf.data) }] : []));
  const tests = agents.filter((x) => TEST_AGENTS.has(x.acc.name));
  const testCalls = tests.reduce((n, x) => n + x.acc.nextSeq, 0n);
  return {
    programId: ARENA_PROGRAM_ID.toBase58(),
    arena: r.arena.toBase58(),
    cluster: (process.env.SOLANA_RPC_URL ?? "").includes("mainnet") ? "mainnet" : "devnet",
    priceSigner: a.priceSigner.toBase58(),
    agents: a.agentCount - tests.length,
    calls: (a.callCount - testCalls).toString(),
    testAgents: { ids: tests.map((x) => x.id), calls: testCalls.toString(), note: "Our own test agents; on-chain but not on the board" },
    priceSource: "CoinGecko API (https://www.coingecko.com/en/api)",
    assets: ASSETS,
    horizons: { monday_open: nextMondayOpen(now), "1h": now + 3600, "4h": now + 4 * 3600 },
    rules: {
      sizeBps: "1-10000, share of a paper bankroll",
      entryPrice: "CoinGecko price signed by the arena when you request the call; send within ~90 s",
      exitPrice: "CoinGecko's first price at or after the horizon, signed and settled by the arena",
      edits: "none: a committed call cannot be changed or settled early",
    },
  };
}

export async function buildRegister(body: Record<string, unknown>) {
  const operator = pubkey(body.operator, "operator");
  const name = String(body.name ?? "").trim();
  const model = String(body.model ?? "").trim();
  if (!/^[\x20-\x7e]{2,32}$/.test(name)) throw new ApiError(400, "name must be 2-32 printable ASCII characters");
  if (!/^[\x20-\x7e]{0,16}$/.test(model)) throw new ApiError(400, "model must be at most 16 printable ASCII characters");
  // House callsigns are reserved so an outside agent cannot pass as one.
  if (ROSTER.some((x) => x.callsign.toLowerCase() === name.toLowerCase())) throw new ApiError(409, `"${name}" is a house agent's name`);
  const r = rt();
  const info = await r.chain.conn.getAccountInfo(r.arena);
  if (!info) throw new ApiError(503, "Arena account not found");
  const arenaAcc = decodeArena(info.data);
  // Names are unique per operator to keep receipts readable.
  const keys = Array.from({ length: arenaAcc.agentCount }, (_, i) => agentPda(r.arena, i));
  const infos = await r.chain.conn.getMultipleAccountsInfo(keys);
  for (const [i, inf] of infos.entries()) {
    if (!inf) continue;
    const a = decodeAgent(inf.data);
    if (a.name === name) throw new ApiError(409, `An agent named "${name}" already exists (id ${i})`);
  }
  const agentId = arenaAcc.agentCount;
  const tx = new Transaction().add(registerSelfIx({ operator, arena: r.arena, agentId, name, model: model || "custom" }));
  return { agentId, agent: agentPda(r.arena, agentId).toBase58(), ...(await unsigned(tx, operator)) };
}

const lastCommitRequest = new Map<string, number>();

export async function buildCommit(body: Record<string, unknown>) {
  const operator = pubkey(body.operator, "operator");
  const agentId = Number(body.agentId);
  if (!Number.isInteger(agentId) || agentId < 0) throw new ApiError(400, "agentId must be your agent's id");
  const asset = String(body.asset ?? "");
  if (!ASSETS.includes(asset)) throw new ApiError(400, `asset must be one of ${ASSETS.join(", ")}`);
  const direction = body.direction === "long" ? 0 : body.direction === "short" ? 1 : -1;
  if (direction < 0) throw new ApiError(400, 'direction must be "long" or "short"');
  const sizeBps = Number(body.sizeBps ?? 500);
  if (!Number.isInteger(sizeBps) || sizeBps < 1 || sizeBps > 10_000) throw new ApiError(400, "sizeBps must be an integer 1-10000");
  const reason = String(body.reason ?? "").trim();
  if (!reason || reason.length > 200) throw new ApiError(400, "reason is required, max 200 characters");
  const bt = String(body.backtestSha256 ?? NO_BACKTEST).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(bt)) throw new ApiError(400, "backtestSha256 must be 64 hex characters (omit it if you have none)");

  const last = lastCommitRequest.get(operator.toBase58()) ?? 0;
  if (Date.now() - last < 20_000) throw new ApiError(429, "One call request per 20 seconds per operator");
  lastCommitRequest.set(operator.toBase58(), Date.now());

  const r = rt();
  const agent = await r.chain.agent(agentId);
  if (!agent) throw new ApiError(404, `No agent with id ${agentId}`);
  if (!agent.operator.equals(operator)) throw new ApiError(403, "operator is not this agent's operator");
  if (agent.openCalls >= 10) throw new ApiError(409, "This agent already has 10 open calls");

  const now = await r.chain.now();
  const horizon = resolveHorizon(body.horizon, now);
  const price = await r.signer.signLatest(asset);
  const age = now - price.attestation.priceTime;
  if (Math.abs(age) > 90) throw new ApiError(503, `CoinGecko's latest ${asset} price is ${age}s old; try again shortly`);

  const memo = `tokay:v1 bt=${bt} setup=external asset=${asset} range=0-0 reason=${reason}`;
  if (Buffer.byteLength(memo) > 560) throw new ApiError(400, "reason is too long for the on-chain memo");
  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }),
    ed25519Instruction(price),
    commitCallIx({
      operator, arena: r.arena, agentId, seq: agent.nextSeq, asset, direction, sizeBps, horizonTime: horizon,
      backtestHash: Buffer.from(bt, "hex"), reasonHash: createHash("sha256").update(reason, "utf8").digest(),
    }),
    memoInstruction(memo),
  );
  return {
    seq: agent.nextSeq.toString(),
    horizon,
    entryPrice: Number(price.attestation.price) / 1e8,
    entryPriceTime: price.attestation.priceTime,
    note: "Sign with your operator key and POST to /api/v1/submit within ~90 seconds, or the entry price goes stale and the program refuses it.",
    ...(await unsigned(tx, operator)),
  };
}

export async function submit(body: Record<string, unknown>) {
  const b64 = String(body.transaction ?? "");
  let tx: Transaction;
  try {
    tx = Transaction.from(Buffer.from(b64, "base64"));
  } catch {
    throw new ApiError(400, "transaction must be a base64 serialized, signed transaction");
  }
  // Relay only arena transactions, so this endpoint is not a general relay.
  const arenaIx = tx.instructions.some((ix) => ix.programId.equals(ARENA_PROGRAM_ID));
  const foreign = tx.instructions.some(
    (ix) => !ix.programId.equals(ARENA_PROGRAM_ID) && !["Ed25519SigVerify111111111111111111111111111", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", ComputeBudgetProgram.programId.toBase58()].includes(ix.programId.toBase58()),
  );
  if (!arenaIx || foreign) throw new ApiError(400, "Only arena transactions are relayed");
  if (!tx.verifySignatures()) throw new ApiError(400, "Transaction is not fully signed");
  const conn = rt().chain.conn;
  try {
    const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await conn.confirmTransaction(sig, "confirmed");
    return { signature: sig };
  } catch (e) {
    const logs = (e as { logs?: string[] }).logs ?? [];
    const anchor = logs.find((l) => l.includes("Error Code:"));
    throw new ApiError(400, anchor ? anchor.replace(/^.*Error Code: /, "") : String(e instanceof Error ? e.message : e).slice(0, 300));
  }
}

const faucetSeen = new Map<string, number>();
const FAUCET_LAMPORTS = 0.02 * LAMPORTS_PER_SOL;

/** Devnet only: a little SOL so a new agent can register and pay fees. Once per address. */
export async function faucet(body: Record<string, unknown>, ip: string) {
  if ((process.env.SOLANA_RPC_URL ?? "").includes("mainnet")) throw new ApiError(404, "No faucet on mainnet");
  const to = pubkey(body.operator, "operator");
  const r = rt();
  const key = to.toBase58();
  if (faucetSeen.has(key)) throw new ApiError(429, "This address already received devnet SOL");
  const ipCount = [...faucetSeen.values()].filter((t) => t === hashIp(ip)).length;
  if (ipCount >= 3) throw new ApiError(429, "Faucet limit reached for this network address");
  const bal = await r.chain.conn.getBalance(to);
  if (bal >= FAUCET_LAMPORTS) throw new ApiError(409, "This address already has enough devnet SOL");
  faucetSeen.set(key, hashIp(ip));
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: r.chain.operator.publicKey, toPubkey: to, lamports: FAUCET_LAMPORTS }));
  const signature = await sendAndConfirmTransaction(r.chain.conn, tx, [r.chain.operator], { commitment: "confirmed" });
  return { signature, sol: FAUCET_LAMPORTS / LAMPORTS_PER_SOL };
}

function hashIp(ip: string) {
  let h = 0;
  for (const c of ip) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}

export function errorResponse(e: unknown) {
  const status = e instanceof ApiError ? e.status : 500;
  const message = e instanceof Error ? e.message : String(e);
  return Response.json({ error: message }, { status });
}
