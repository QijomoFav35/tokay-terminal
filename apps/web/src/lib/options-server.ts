/**
 * Server side of Tokay Options: live fair value, volatility, signed quotes, the test USDC
 * faucet and automatic settlement. Prices are computed here and signed with the price
 * signer; the devnet program refuses anything not signed, expired or meant for another wallet.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { HL_MAP } from "@tokay/venues";
import { MARKETS } from "@tokay/research";
import { LISTED_EXPIRIES, capWidth, nextExpiry, paramsFor, quote, seasonalVol, strikeGrid, twap, type Quote, type Side } from "@tokay/options";
import {
  OPTIONS_PROGRAM_ID, POSITION_SIZE, ata, createAtaIx, decodePosition, ed25519Ix, encodeQuote, encodeSettlePrice, mintToIx, poolPda,
  settleIx, sign, toUsdcUnits, type PositionAccount,
} from "@tokay/options/chain";
import { DEVNET } from "@tokay/options/devnet";

export type Expiry = (typeof LISTED_EXPIRIES)[number];
export const EXPIRIES = LISTED_EXPIRIES;
export const QUOTE_TTL_SECS = 30;
/** Most contracts in one purchase (one contract = one share's worth). */
export const MAX_SIZE = 50;
/** Quotes are refused when the two price sources disagree by more than this. */
export const MAX_SOURCE_GAP_PCT = 1;

const RPC = process.env.SOLANA_DEVNET_RPC_URL ?? DEVNET.rpc;
export const connection = () => new Connection(RPC, "confirmed");

function secret(name: string): Keypair | null {
  const v = process.env[name];
  const m = v?.match(/\[[\d\s,]+\]/);
  if (!m) return null;
  const b = Uint8Array.from(JSON.parse(m[0]) as number[]);
  return b.length === 64 ? Keypair.fromSecretKey(b) : null;
}
export const priceSigner = () => secret("PRICE_SIGNER_SECRET");
/** The test USDC mint authority is the price signer (devnet only), so no extra secret is needed. */
export const faucetKey = () => secret("TEST_USDC_FAUCET_SECRET") ?? priceSigner();

/** Stocks that can be listed: they have a perp to settle on. */
export const UNDERLYINGS = MARKETS.filter((m) => m.kind === "stock" && HL_MAP[m.symbol]).map((m) => ({ symbol: m.symbol, name: m.name, underlying: m.underlying ?? m.symbol.replace(/x$/, "") }));
export const isListed = (s: string) => UNDERLYINGS.some((u) => u.symbol === s);

const memo = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ttl: number, f: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttl * 1000) return hit.v as T;
  const v = await f();
  memo.set(key, { at: Date.now(), v });
  return v;
}

async function hl<T>(body: unknown): Promise<T> {
  const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000), cache: "no-store" });
  if (!r.ok) throw new Error(`Hyperliquid ${r.status}`);
  return (await r.json()) as T;
}

export interface Spot {
  usd: number;
  sources: { venue: string; usd: number }[];
  gapPct: number;
  at: number;
}

/** Fair value of the real share: median of the Hyperliquid perp mark and any CoinGecko-listed perp. */
export async function spot(symbol: string): Promise<Spot | null> {
  const u = UNDERLYINGS.find((x) => x.symbol === symbol);
  if (!u) return null;
  const sources: { venue: string; usd: number }[] = [];
  const mids = await cached("hl-mids", 10, () => hl<Record<string, string>>({ type: "allMids", dex: "xyz" })).catch(() => null);
  const mark = Number(mids?.[HL_MAP[symbol].coin]);
  if (mark > 0) sources.push({ venue: "Hyperliquid", usd: mark });
  const cg = await cached("cg-derivatives", 60, async () => {
    const r = await fetch("https://pro-api.coingecko.com/api/v3/derivatives", { headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" }, signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
    return (await r.json()) as { market: string; symbol: string; price: string }[];
  }).catch(() => []);
  const re = new RegExp(`(^|[^A-Z])${u.underlying}([^A-Z]|$)`);
  for (const x of cg) if (re.test((x.symbol ?? "").toUpperCase()) && !/hyperliquid/i.test(x.market) && Number(x.price) > 0) sources.push({ venue: `${x.market} via CoinGecko`, usd: Number(x.price) });
  if (!sources.length) return null;
  const s = sources.map((x) => x.usd).sort((a, b) => a - b);
  const mid = s.length >> 1;
  const usd = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return { usd, sources: sources.slice(0, 5), gapPct: ((s[s.length - 1] - s[0]) / usd) * 100, at: Math.floor(Date.now() / 1000) };
}

/** Hourly perp closes for the last 61 days, keyed by close time. */
export async function hourly(symbol: string): Promise<{ t: number; p: number }[]> {
  return cached(`hourly:${symbol}`, 600, async () => {
    const end = Date.now();
    const c = await hl<{ T: number; c: string }[]>({ type: "candleSnapshot", req: { coin: HL_MAP[symbol].coin, interval: "1h", startTime: end - 61 * 86_400_000, endTime: end } });
    return c.map((x) => ({ t: Math.round((x.T + 1) / 1000), p: Number(x.c) })).filter((x) => x.p > 0 && x.t <= end / 1000);
  });
}

export interface QuoteView extends Quote {
  symbol: string;
  expiryKind: Expiry;
  expiry: number;
  size: number;
  spot: number;
  vol: number;
}

export async function price(symbol: string, side: Side, strike: number, expiryKind: Expiry, size: number, now = Math.floor(Date.now() / 1000)): Promise<QuoteView> {
  if (!isListed(symbol)) throw new UserError("That stock is not listed.");
  if (!EXPIRIES.includes(expiryKind)) throw new UserError("Expiry must be 1h or 1d.");
  if (!(Number.isInteger(size) && size >= 1 && size <= MAX_SIZE)) throw new UserError(`Size must be a whole number from 1 to ${MAX_SIZE}.`);
  const s = await spot(symbol);
  if (!s) throw new UserError("No live price for this stock right now. Try again in a minute.");
  if (s.gapPct > MAX_SOURCE_GAP_PCT) throw new UserError(`Price sources disagree by ${s.gapPct.toFixed(2)}%. Quotes are paused until they agree within ${MAX_SOURCE_GAP_PCT}%.`);
  if (!strikeGrid(s.usd).includes(strike)) throw new UserError("Strike is not on the current grid. Refresh and pick again.");
  const expiry = nextExpiry(expiryKind, now);
  const vol = seasonalVol(await hourly(symbol), now, expiry);
  if (vol === null) throw new UserError("Not enough price history to price this contract.");
  const q = quote({ side, spot: s.usd, strike, width: capWidth(strike), hoursToExpiry: (expiry - now) / 3600, vol, size }, paramsFor(expiryKind));
  return { ...q, symbol, expiryKind, expiry, size, spot: s.usd, vol };
}

export class UserError extends Error {}

/** A quote the buyer's wallet can take to the program: the terms and the price signer's signature. */
export async function signedQuote(p: { symbol: string; side: Side; strike: number; expiry: Expiry; size: number; buyer: string }) {
  const key = priceSigner();
  if (!key) throw new Error("PRICE_SIGNER_SECRET is not set");
  let buyer: PublicKey;
  try { buyer = new PublicKey(p.buyer); } catch { throw new UserError("Not a Solana wallet address."); }
  const now = Math.floor(Date.now() / 1000);
  const q = await price(p.symbol, p.side, p.strike, p.expiry, p.size, now);
  const quoteId = new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigUint64(0, true) & ((1n << 63n) - 1n);
  const msg = encodeQuote({
    pool: poolPda(), asset: p.symbol, side: p.side, strikeUsd: p.strike, widthUsd: q.width, expiry: q.expiry, costUnits: toUsdcUnits(q.totalCost),
    validUntil: now + QUOTE_TTL_SECS, buyer, quoteId, maxPayoutUnits: toUsdcUnits(q.maxPayout),
  });
  const s = sign(msg, key.secretKey);
  return {
    quote: q, quoteId: quoteId.toString(), validUntil: now + QUOTE_TTL_SECS,
    signed: { message: s.message.toString("base64"), signature: s.signature.toString("base64"), signer: s.signer.toString("base64") },
    mint: DEVNET.testUsdcMint, programId: OPTIONS_PROGRAM_ID.toBase58(),
  };
}

// ---------------- faucet ----------------

const FAUCET_USDC = 1_000;
const FAUCET_SOL_LAMPORTS = 20_000_000; // 0.02 SOL: fees plus account rent for a few positions
const FAUCET_COOLDOWN_SECS = 24 * 3600;
const dataDir = () => process.env.DATA_DIR ?? join(process.cwd(), "data");

function faucetLog(): Record<string, number> {
  const f = join(dataDir(), "faucet.json");
  try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}; } catch { return {}; }
}
function faucetSave(log: Record<string, number>) {
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(join(dataDir(), "faucet.json"), JSON.stringify(log));
}

/** The signer pays settlement and agent fees; the faucet never gives away SOL below this. */
const SIGNER_SOL_FLOOR = 2_000_000_000;
const FAUCET_SOL_DROPS_PER_DAY = 50;
const FAUCET_CLAIMS_PER_DAY = 1_000;
const inFlight = new Set<string>();
const faucetDay = { day: 0, claims: 0, solDrops: 0 };

export async function faucet(wallet: string) {
  const key = faucetKey();
  if (!key) throw new Error("PRICE_SIGNER_SECRET is not set");
  let owner: PublicKey;
  try { owner = new PublicKey(wallet); } catch { throw new UserError("Not a Solana wallet address."); }
  const id = owner.toBase58();
  if (inFlight.has(id)) throw new UserError("A drop to this wallet is already on its way.");
  inFlight.add(id);
  try { return await faucetOnce(key, owner); } finally { inFlight.delete(id); }
}

async function faucetOnce(key: Keypair, owner: PublicKey) {
  const day = Math.floor(Date.now() / 86_400_000);
  if (faucetDay.day !== day) Object.assign(faucetDay, { day, claims: 0, solDrops: 0 });
  if (faucetDay.claims >= FAUCET_CLAIMS_PER_DAY) throw new UserError("The faucet has reached today's limit. Try again tomorrow.");
  const log = faucetLog();
  const now = Math.floor(Date.now() / 1000);
  const last = log[owner.toBase58()] ?? 0;
  if (now - last < FAUCET_COOLDOWN_SECS) throw new UserError(`This wallet got test USDC in the last 24 hours. Next drop after ${new Date((last + FAUCET_COOLDOWN_SECS) * 1000).toUTCString()}.`);
  const c = connection();
  const mint = new PublicKey(DEVNET.testUsdcMint);
  const tx = new Transaction();
  const giveSol = (await c.getBalance(owner)) < 10_000_000 && faucetDay.solDrops < FAUCET_SOL_DROPS_PER_DAY && (await c.getBalance(key.publicKey)) > SIGNER_SOL_FLOOR;
  if (giveSol) tx.add(SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: owner, lamports: FAUCET_SOL_LAMPORTS }));
  tx.add(createAtaIx(key.publicKey, owner, mint), mintToIx(mint, ata(owner, mint), key.publicKey, toUsdcUnits(FAUCET_USDC)));
  const sig = await sendAndConfirmTransaction(c, tx, [key], { commitment: "confirmed" });
  log[owner.toBase58()] = now;
  faucetSave(log);
  faucetDay.claims++;
  if (giveSol) faucetDay.solDrops++;
  return { signature: sig, usdc: FAUCET_USDC };
}

// ---------------- positions and settlement ----------------

/** One position by its account address, or null if it is not a Tokay position. */
export async function onePosition(address: string): Promise<PositionAccount | null> {
  let key: PublicKey;
  try { key = new PublicKey(address); } catch { return null; }
  const a = await connection().getAccountInfo(key);
  if (!a || !a.owner.equals(OPTIONS_PROGRAM_ID) || a.data.length !== POSITION_SIZE) return null;
  return decodePosition(key, a.data as Buffer);
}

export async function positions(buyer?: string): Promise<PositionAccount[]> {
  const filters: ({ dataSize: number } | { memcmp: { offset: number; bytes: string } })[] = [{ dataSize: POSITION_SIZE }];
  if (buyer) filters.push({ memcmp: { offset: 8 + 32, bytes: new PublicKey(buyer).toBase58() } });
  const accts = await connection().getProgramAccounts(OPTIONS_PROGRAM_ID, { filters });
  return accts.map((a) => decodePosition(a.pubkey, a.account.data as Buffer)).sort((a, b) => b.openedAt - a.openedAt);
}

/**
 * Settlement price: time-weighted average of the Hyperliquid perp over the 30 minutes
 * before expiry, from 1-minute candles. Returns null until those candles exist.
 */
export async function settlementPrice(symbol: string, expiry: number): Promise<{ usd: number; points: number } | null> {
  const f = join(dataDir(), "settle-prices.json");
  const key = `${symbol}:${expiry}`;
  let book: Record<string, { usd: number; points: number }> = {};
  try { book = JSON.parse(readFileSync(f, "utf8")); } catch { /* first run */ }
  if (book[key]) return book[key];
  const px = await cached(`settle:${key}`, expiry < Date.now() / 1000 - 120 ? 86_400 : 20, async () => {
    const from = expiry - 30 * 60;
    const c = await hl<{ t: number; o: string; c: string }[]>({ type: "candleSnapshot", req: { coin: HL_MAP[symbol].coin, interval: "1m", startTime: from * 1000, endTime: expiry * 1000 } });
    const pts = c.filter((x) => x.t / 1000 >= from && x.t / 1000 < expiry).map((x) => ({ t: Math.floor(x.t / 1000), p: Number(x.o) }));
    if (pts.length < 25) return null; // allow a few missing minutes, never a thin window
    pts.push({ t: expiry, p: Number(c[c.length - 1].c) });
    const usd = twap(pts, from, expiry);
    return usd ? { usd: Math.round(usd * 1e4) / 1e4, points: pts.length - 1 } : null;
  });
  // Keep the first final price for each expiry, so a restart never signs a different one.
  if (px && expiry < Date.now() / 1000 - 120) {
    book[key] = px;
    try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(f, JSON.stringify(book)); } catch { /* read-only disk: the in-memory cache still holds it */ }
  }
  return px;
}

/** Signed settlement price anyone can attach to a settle transaction. */
export async function signedSettlement(symbol: string, expiry: number) {
  const key = priceSigner();
  if (!key) throw new Error("PRICE_SIGNER_SECRET is not set");
  // Wait two minutes so the last minute candle is final: every caller then gets the same price.
  if (expiry > Date.now() / 1000 - 120) throw new UserError("Not expired yet, or settlement price not final; try two minutes after expiry.");
  const px = await settlementPrice(symbol, expiry);
  if (!px) throw new UserError("Settlement price is not available yet.");
  const s = sign(encodeSettlePrice(poolPda(), symbol, px.usd, expiry), key.secretKey);
  return { price: px.usd, minutes: px.points, signed: { message: s.message.toString("base64"), signature: s.signature.toString("base64"), signer: s.signer.toString("base64") } };
}

/** Settles every expired open position. The faucet key pays the fees; settlement itself is permissionless. */
export async function settleDue(): Promise<{ settled: string[]; waiting: number; failed: string[] }> {
  const key = faucetKey(), signer = priceSigner();
  if (!key || !signer) return { settled: [], waiting: 0, failed: [] };
  const now = Math.floor(Date.now() / 1000);
  const due = (await positions()).filter((p) => p.status === "open" && p.expiry <= now - 120);
  const c = connection();
  const mint = new PublicKey(DEVNET.testUsdcMint);
  const out = { settled: [] as string[], waiting: 0, failed: [] as string[] };
  for (const p of due) {
    try {
      const px = await settlementPrice(p.asset, p.expiry);
      if (!px) { out.waiting++; continue; }
      const s = sign(encodeSettlePrice(poolPda(), p.asset, px.usd, p.expiry), signer.secretKey);
      const tx = new Transaction().add(ed25519Ix(s), settleIx({ position: p.address, buyerToken: ata(p.buyer, mint) }));
      out.settled.push(await sendAndConfirmTransaction(c, tx, [key], { commitment: "confirmed" }));
    } catch (e) {
      console.error("[options] settle failed", p.address.toBase58(), e instanceof Error ? e.message : e);
      out.failed.push(p.address.toBase58());
    }
  }
  return out;
}

export function startSettler() {
  const g = globalThis as unknown as { __tokaySettler?: boolean };
  if (g.__tokaySettler) return;
  g.__tokaySettler = true;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    settleDue()
      .then((r) => { if (r.settled.length || r.failed.length) console.log(`[options] settled ${r.settled.length}, waiting ${r.waiting}, failed ${r.failed.length}`); })
      .catch((e) => console.error("[options] settle pass failed", e))
      .finally(() => { running = false; });
  };
  setTimeout(tick, 15_000);
  setInterval(tick, 5 * 60_000);
}
