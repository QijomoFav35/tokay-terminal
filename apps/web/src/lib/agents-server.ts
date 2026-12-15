/**
 * Option-trading agents on devnet. Each agent is a wallet derived from the price signer
 * key and the agent's id, so no new secret is stored. Every hour each agent reads recent
 * real-share prices, applies its written rule, and buys at most one contract through the
 * same signed-quote path a person uses. Results are read from chain.
 */
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { capWidth, paramsFor, quote, strikeGrid } from "@tokay/options";
import { HOUSE_AGENTS, LIMITS, decide, describeRules, edgeCheck, pickStrike, validateRules, type AgentDef, type AgentRules, type Series } from "@tokay/options/agents";
import { ata, buyIx, createAtaIx, ed25519Ix, mintToIx, toUsdcUnits } from "@tokay/options/chain";
import { DEVNET } from "@tokay/options/devnet";
import { UNDERLYINGS, UserError, connection, hourly, positions, price, priceSigner, signedQuote, spot } from "./options-server";

const MAX_USER_AGENTS = 100;
const CREATES_PER_VISITOR_PER_DAY = 5;
const REFILL_BELOW_USDC = 50;
const START_USDC = 1_000;
const SOL_FLOOR = 10_000_000, SOL_TOPUP = 20_000_000;

interface RunState { slot?: number; hour?: number; day: number; trades: number; last?: { at: number; outcome: "bought" | "skipped" | "failed"; detail: string; tx?: string } }
interface LogLine { at: number; agent: string; name: string; house: boolean; outcome: "bought" | "skipped" | "failed"; detail: string; tx?: string }
interface Store { agents: AgentDef[]; runs: Record<string, RunState>; creates: Record<string, { day: number; n: number }>; log?: LogLine[] }
const LOG_KEEP = 300;

const file = () => join(process.env.DATA_DIR ?? join(process.cwd(), "data"), "options-agents.json");
function load(): Store {
  try { if (existsSync(file())) return JSON.parse(readFileSync(file(), "utf8")) as Store; } catch { /* start empty */ }
  return { agents: [], runs: {}, creates: {} };
}
function save(s: Store) {
  mkdirSync(join(file(), ".."), { recursive: true });
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(s));
  renameSync(tmp, file()); // atomic replace: a crash never leaves a half-written file
}

export const allAgents = (s = load()): AgentDef[] => [...HOUSE_AGENTS, ...s.agents];

/** The agent's devnet wallet: HMAC-SHA256(price signer secret, agent id) as an Ed25519 seed. */
export function agentKey(id: string): Keypair {
  const signer = priceSigner();
  if (!signer) throw new Error("PRICE_SIGNER_SECRET is not set");
  const seed = createHmac("sha256", Buffer.from(signer.secretKey)).update(`tokay-options-agent:${id}`).digest();
  return Keypair.fromSeed(Uint8Array.from(seed));
}

async function ensureFunded(kp: Keypair) {
  const signer = priceSigner()!;
  const c = connection();
  const mint = new PublicKey(DEVNET.testUsdcMint);
  const tx = new Transaction();
  if ((await c.getBalance(kp.publicKey)) < SOL_FLOOR) tx.add(SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: kp.publicKey, lamports: SOL_TOPUP }));
  const bal = await c.getTokenAccountBalance(ata(kp.publicKey, mint)).then((b) => Number(b.value.uiAmount ?? 0), () => 0);
  if (bal < REFILL_BELOW_USDC) tx.add(createAtaIx(signer.publicKey, kp.publicKey, mint), mintToIx(mint, ata(kp.publicKey, mint), signer.publicKey, toUsdcUnits(START_USDC)));
  if (tx.instructions.length) await sendAndConfirmTransaction(c, tx, [signer], { commitment: "confirmed" });
}

async function series(symbols: string[]): Promise<Series[]> {
  const list = symbols.length ? symbols : UNDERLYINGS.map((u) => u.symbol);
  const out: Series[] = [];
  for (const symbol of list) {
    const [s, closes] = await Promise.all([spot(symbol).catch(() => null), hourly(symbol).catch(() => [])]);
    if (s && closes.length) out.push({ symbol, spot: s.usd, closes });
  }
  return out;
}

/** Value rule: the at-the-price 1-day contract whose price is closest to its value without markup. */
async function bestValue(rules: AgentRules, data: Series[]) {
  let best: { symbol: string; side: "call" | "put"; ratio: number } | null = null;
  for (const d of data) for (const side of ["call", "put"] as const) {
    const strike = pickStrike(strikeGrid(d.spot), d.spot, side, rules.strikeSteps);
    const q = await price(d.symbol, side, strike, rules.expiry, rules.size).catch(() => null);
    if (!q) continue;
    const fair = quote({ side, spot: q.spot, strike, width: capWidth(strike), hoursToExpiry: (q.expiry - Date.now() / 1000) / 3600, vol: q.vol, size: rules.size }, { ...paramsFor(rules.expiry), volMarkup: 0, feeRate: 0, minFee: 0 });
    if (fair.premium <= 0) continue;
    const ratio = q.totalCost / fair.premium;
    if (!best || ratio < best.ratio) best = { symbol: d.symbol, side, ratio };
  }
  return best;
}

const slotOf = (def: AgentDef, now: number) => Math.floor(now / ((def.everyMinutes ?? 60) * 60));

async function runAgent(def: AgentDef, st: RunState, now: number): Promise<RunState> {
  const day = Math.floor(now / 86_400);
  const next: RunState = { ...st, slot: slotOf(def, now), day, trades: st.day === day ? st.trades : 0 };
  if (next.trades >= def.rules.perDay) return { ...next, last: { at: now, outcome: "skipped", detail: `Reached its ${def.rules.perDay} ${def.rules.perDay === 1 ? "trade" : "trades"} for today.` } };
  try {
    const data = await series(def.rules.symbols);
    let intent = decide(def.rules, data, now);
    if ("scanValue" in intent) {
      const b = await bestValue(def.rules, data);
      intent = b ? { symbol: b.symbol, side: b.side, reason: `Best value: priced at ${b.ratio.toFixed(2)}x its value without markup.` } : { skip: "No contract could be priced." };
    }
    if ("skip" in intent) return { ...next, last: { at: now, outcome: "skipped", detail: intent.skip } };
    const kp = agentKey(def.id);
    await ensureFunded(kp);
    // Pick the strike from the same live price the quote is made from; if the price moves
    // the grid between the two, pick again once.
    const quoteNow = async () => {
      const live = await spot(intent.symbol);
      if (!live) throw new UserError("No live price.");
      const strike = pickStrike(strikeGrid(live.usd), live.usd, intent.side, def.rules.strikeSteps);
      return { strike, q: await signedQuote({ symbol: intent.symbol, side: intent.side, strike, expiry: def.rules.expiry, size: def.rules.size, buyer: kp.publicKey.toBase58() }) };
    };
    const { strike, q } = await quoteNow().catch((e) => { if (e instanceof UserError && /grid/.test(e.message)) return quoteNow(); throw e; });
    const ser = data.find((d) => d.symbol === intent.symbol);
    if (!ser) return { ...next, last: { at: now, outcome: "skipped", detail: "No price history for that stock." } };
    const edge = edgeCheck({ rules: def.rules, series: ser, side: intent.side, strike, width: q.quote.width, hoursToExpiry: (q.quote.expiry - now) / 3600, costPerContract: q.quote.totalCost / def.rules.size });
    if (!edge.ok) return { ...next, last: { at: now, outcome: "skipped", detail: edge.reason } };
    const mint = new PublicKey(DEVNET.testUsdcMint);
    const signed = { message: Buffer.from(q.signed.message, "base64"), signature: Buffer.from(q.signed.signature, "base64"), signer: Buffer.from(q.signed.signer, "base64") };
    const tx = new Transaction().add(ed25519Ix(signed), buyIx({ buyer: kp.publicKey, buyerToken: ata(kp.publicKey, mint), quoteId: BigInt(q.quoteId) }));
    const sig = await sendAndConfirmTransaction(connection(), tx, [kp], { commitment: "confirmed" });
    const detail = `${intent.reason} ${edge.reason} Bought ${def.rules.size} ${intent.symbol.replace(/x$/, "")} ${strike} ${intent.side}${def.rules.size > 1 ? "s" : ""}, ${def.rules.expiry}, for $${q.quote.totalCost.toFixed(2)}.`;
    return { ...next, trades: next.trades + 1, last: { at: now, outcome: "bought", detail, tx: sig } };
  } catch (e) {
    const msg = e instanceof UserError ? e.message : "Could not trade this hour.";
    if (!(e instanceof UserError)) console.error("[agents]", def.id, e instanceof Error ? e.message : e);
    return { ...next, last: { at: now, outcome: "failed", detail: msg } };
  }
}

/** Runs every agent whose slot (its own cadence: 15, 20, 30 or 60 minutes) has not run yet. */
export async function runAgentsDue() {
  if (!priceSigner()) return { ran: 0 };
  let ran = 0;
  for (const def of allAgents(load())) {
    const now = Math.floor(Date.now() / 1000);
    const s = load();
    const st = s.runs[def.id] ?? { day: 0, trades: 0 };
    const slot = slotOf(def, now);
    if ((st.slot ?? (st.hour !== undefined && (def.everyMinutes ?? 60) === 60 ? st.hour : -1)) === slot) continue;
    const res = await runAgent(def, st, now);
    const fresh = load(); // reread: a visitor may have created an agent meanwhile
    fresh.runs[def.id] = res;
    if (res.last) fresh.log = [{ at: res.last.at, agent: def.id, name: def.name, house: def.house, outcome: res.last.outcome, detail: res.last.detail, tx: res.last.tx }, ...(fresh.log ?? [])].slice(0, LOG_KEEP);
    save(fresh); // after each agent, so a restart mid-pass never repeats a trade
    ran++;
  }
  return { ran };
}

/** Latest decisions by every agent, bought, skipped or failed. */
export const decisionLog = (n = 40) => (load().log ?? []).slice(0, n);

export function startAgents() {
  const g = globalThis as unknown as { __tokayAgents?: boolean };
  if (g.__tokayAgents) return;
  g.__tokayAgents = true;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runAgentsDue().then((r) => { if (r.ran) console.log(`[agents] ran ${r.ran}`); }).catch((e) => console.error("[agents] pass failed", e)).finally(() => { running = false; });
  };
  setTimeout(tick, 30_000);
  setInterval(tick, 60_000);
}

export function createAgent(input: { name?: string; rules?: Partial<AgentRules> }, visitor: string) {
  const s = load();
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > LIMITS.name || !/^[\p{L}\p{N} .'-]+$/u.test(name)) throw new UserError(`Name it with 2 to ${LIMITS.name} letters or numbers.`);
  if (allAgents(s).some((a) => a.name.toLowerCase() === name.toLowerCase())) throw new UserError("That name is taken.");
  if (s.agents.length >= MAX_USER_AGENTS) throw new UserError("The agent list is full for this test.");
  let rules: AgentRules;
  try { rules = validateRules(input.rules ?? {}, UNDERLYINGS.map((u) => u.symbol)); } catch (e) { throw new UserError(e instanceof Error ? e.message : "Invalid rules."); }
  const day = Math.floor(Date.now() / 86_400_000);
  const v = createHash("sha256").update(visitor).digest("hex").slice(0, 16);
  const c = s.creates[v]?.day === day ? s.creates[v] : { day, n: 0 };
  if (c.n >= CREATES_PER_VISITOR_PER_DAY) throw new UserError(`You can create ${CREATES_PER_VISITOR_PER_DAY} agents a day.`);
  const id = `u-${createHash("sha256").update(`${name}:${Date.now()}:${Math.random()}`).digest("hex").slice(0, 12)}`;
  const def: AgentDef = { id, name, role: describeRules(rules), rules, house: false, createdAt: Math.floor(Date.now() / 1000) };
  s.agents.push(def);
  s.creates[v] = { day, n: c.n + 1 };
  save(s);
  return { id, name, wallet: agentKey(id).publicKey.toBase58(), role: def.role, firstRun: "within the next hour" };
}

/** Leaderboard: every agent's results from chain. */
export async function leaderboard() {
  const s = load();
  const defs = allAgents(s);
  const wallets = new Map(defs.map((d) => [agentKey(d.id).publicKey.toBase58(), d]));
  const all = await positions();
  const rows = defs.map((d) => {
    const w = agentKey(d.id).publicKey.toBase58();
    const mine = all.filter((p) => p.buyer.toBase58() === w);
    const done = mine.filter((p) => p.status !== "open");
    const spent = done.reduce((a, p) => a + p.costUsdc, 0), back = done.reduce((a, p) => a + p.payoutUsdc, 0);
    return {
      id: d.id, name: d.name, role: d.house ? d.role : describeRules(d.rules), house: d.house, wallet: w, createdAt: d.createdAt,
      trades: mine.length, open: mine.filter((p) => p.status === "open").length, settled: done.length,
      wins: done.filter((p) => p.payoutUsdc > p.costUsdc).length,
      spentUsdc: Math.round(spent * 100) / 100, paidUsdc: Math.round(back * 100) / 100, netUsdc: Math.round((back - spent) * 100) / 100,
      returnPct: spent > 0 ? Math.round(((back - spent) / spent) * 1000) / 10 : null,
      last: s.runs[d.id]?.last ?? null,
      recent: mine.slice(0, 5).map((p) => ({ asset: p.asset, side: p.side, strike: p.strikeUsd, expiry: p.expiry, cost: p.costUsdc, status: p.status, payout: p.payoutUsdc, address: p.address.toBase58() })),
    };
  });
  return { agents: rows, agentWallets: wallets.size };
}
