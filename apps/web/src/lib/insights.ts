/**
 * On-chain insights for each listed xStock, read from CoinGecko's on-chain API
 * (Solana DEX pools and trades). Every number on a card is computed here; a language
 * model only writes one or two sentences about what those numbers could mean, and is
 * told to use no other facts and make no forecast. The lean (call or put) comes from a
 * fixed rule on the flow, and the percentage shown is the pricing model's chance that
 * the matching at-the-price 1-day contract pays anything, not a forecast from the model.
 */
import { CG, cached, mintCheck } from "./desk";
import { UNDERLYINGS, price, spot } from "./options-server";
import { pickStrike } from "@tokay/options/agents";
import { strikeGrid } from "@tokay/options";

const H = { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" };
/** A trade at or above this size counts as a whale trade. */
export const WHALE_USD = 2_500;

async function cg<T>(path: string): Promise<T> {
  const r = await fetch(`${CG}${path}`, { headers: H, cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
  return (await r.json()) as T;
}

interface PoolRow { id: string; attributes: { address: string; name: string; reserve_in_usd: string; base_token_price_usd: string; volume_usd: { h1: string; h24: string }; transactions: { h1: { buys: number; sells: number }; h24: { buys: number; sells: number; buyers?: number; sellers?: number } } }; relationships?: { base_token?: { data?: { id?: string } } } }
interface TradeRow { attributes: { block_timestamp: string; kind: "buy" | "sell"; volume_in_usd: string; tx_hash: string; tx_from_address: string } }

export interface Insight {
  symbol: string; underlying: string; name: string;
  pool: { name: string; address: string; liquidityUsd: number; volume24hUsd: number; volume1hUsd: number } | null;
  flow: { buys24h: number; sells24h: number; buys1h: number; sells1h: number; traders24h: number | null };
  whales: { buys: number; sells: number; buyUsd: number; sellUsd: number; largest: { usd: number; kind: "buy" | "sell"; tx: string; at: string } | null };
  tokenUsd: number | null; shareUsd: number | null; premiumPct: number | null;
  lean: "call" | "put" | null; leanWhy: string;
  contract: { side: "call" | "put"; strike: number; chance: number; cost: number } | null;
  meaning: string; writtenBy: "model" | "rule";
}

function leanOf(i: Pick<Insight, "whales" | "flow">): { lean: "call" | "put" | null; why: string } {
  const w = i.whales, wTot = w.buyUsd + w.sellUsd;
  const wNet = wTot ? (w.buyUsd - w.sellUsd) / wTot : 0;
  const tx = i.flow.buys24h + i.flow.sells24h;
  const tNet = tx ? (i.flow.buys24h - i.flow.sells24h) / tx : 0;
  if (w.buys + w.sells >= 2 && Math.abs(wNet) >= 0.3) return { lean: wNet > 0 ? "call" : "put", why: `Whale ${wNet > 0 ? "buying" : "selling"} was ${Math.round(Math.abs(wNet) * 100)}% one-sided in the last 24 hours.` };
  if (tx >= 100 && Math.abs(tNet) >= 0.15) return { lean: tNet > 0 ? "call" : "put", why: `${Math.round(((tNet > 0 ? i.flow.buys24h : i.flow.sells24h) / tx) * 100)}% of the last 24 hours' trades were ${tNet > 0 ? "buys" : "sells"}.` };
  return { lean: null, why: "Flow was close to even in the last 24 hours." };
}

async function one(u: { symbol: string; name: string; underlying: string }): Promise<Insight> {
  const base: Insight = { ...u, pool: null, flow: { buys24h: 0, sells24h: 0, buys1h: 0, sells1h: 0, traders24h: null }, whales: { buys: 0, sells: 0, buyUsd: 0, sellUsd: 0, largest: null }, tokenUsd: null, shareUsd: null, premiumPct: null, lean: null, leanWhy: "", contract: null, meaning: "", writtenBy: "rule" };
  const m = await mintCheck(u.symbol);
  const s = await spot(u.symbol).catch(() => null);
  base.shareUsd = s?.usd ?? null;
  if ("error" in m) { base.leanWhy = "No on-chain token found."; return base; }
  const pools = await cached(`ins-pools:${m.mint}`, 3600, () => cg<{ data: PoolRow[] }>(`/onchain/networks/solana/tokens/${m.mint}/pools?page=1`)).catch(() => ({ data: [] as PoolRow[] }));
  const mine = pools.data.filter((p) => p.relationships?.base_token?.data?.id === `solana_${m.mint}`);
  const top = (mine.length ? mine : pools.data).sort((a, b) => Number(b.attributes.reserve_in_usd) - Number(a.attributes.reserve_in_usd))[0];
  if (!top) { base.leanWhy = "No DEX pool found."; return base; }
  const a = top.attributes;
  base.pool = { name: a.name, address: a.address, liquidityUsd: Number(a.reserve_in_usd), volume24hUsd: Number(a.volume_usd.h24), volume1hUsd: Number(a.volume_usd.h1) };
  base.flow = { buys24h: a.transactions.h24.buys, sells24h: a.transactions.h24.sells, buys1h: a.transactions.h1.buys, sells1h: a.transactions.h1.sells, traders24h: null };
  base.tokenUsd = Number(a.base_token_price_usd) || null;
  // A pool with almost no trading keeps a stale price; its premium would mislead.
  if (base.tokenUsd && base.shareUsd && base.pool.volume24hUsd >= 1_000 && base.flow.buys24h + base.flow.sells24h >= 10) base.premiumPct = (base.tokenUsd / base.shareUsd - 1) * 100;
  const trades = await cg<{ data: TradeRow[] }>(`/onchain/networks/solana/pools/${a.address}/trades?trade_volume_in_usd_greater_than=${WHALE_USD}`).catch(() => ({ data: [] as TradeRow[] }));
  const since = Date.now() - 86_400_000;
  for (const t of trades.data) {
    const at = Date.parse(t.attributes.block_timestamp);
    if (!(at >= since)) continue;
    const usd = Number(t.attributes.volume_in_usd), k = t.attributes.kind;
    if (k === "buy") { base.whales.buys++; base.whales.buyUsd += usd; } else { base.whales.sells++; base.whales.sellUsd += usd; }
    if (!base.whales.largest || usd > base.whales.largest.usd) base.whales.largest = { usd, kind: k, tx: t.attributes.tx_hash, at: t.attributes.block_timestamp };
  }
  const l = leanOf(base);
  base.lean = l.lean; base.leanWhy = l.why;
  if (l.lean && base.shareUsd) {
    const strike = pickStrike(strikeGrid(base.shareUsd), base.shareUsd, l.lean, 0);
    const q = await price(u.symbol, l.lean, strike, "1d", 1).catch(() => null);
    if (q) base.contract = { side: l.lean, strike, chance: q.probItm, cost: q.totalCost };
  }
  return base;
}

const BANNED = /\b(will|guarantee|definitely|surge|skyrocket|moon|plummet|crash|should buy|should sell|recommend|pressure|upward|downward|bullish|bearish|likely|expect|upside|downside|rally|drop|rise|fall)/i;

/** Every number in a note must match a number in that stock's facts (to rounding, or in thousands). */
function numbersCheck(text: string, facts: Record<string, unknown>): boolean {
  const known = Object.values(facts).filter((v): v is number => typeof v === "number");
  const found = [...text.matchAll(/\$?(\d[\d,]*\.?\d*)\s*(k|K|M)?/g)].map((m) => Number(m[1].replace(/,/g, "")) * (m[2] === "M" ? 1e6 : m[2] ? 1e3 : 1));
  return found.every((n) => n === 0 || known.some((k) => Math.abs(k) > 0 && Math.abs(n - Math.abs(k)) / Math.abs(k) <= 0.02 || Math.abs(n - Math.abs(k)) < 0.011));
}

export const notesStatus: { tried: number; errors: string[]; rejected: string[] } = { tried: 0, errors: [], rejected: [] };

async function explain(cards: Insight[]): Promise<Map<string, string>> {
  notesStatus.tried = 0; notesStatus.errors = []; notesStatus.rejected = [];
  const facts = cards.filter((c) => c.pool).map((c) => ({
    stock: c.underlying, token: c.symbol,
    whaleBuys24h: c.whales.buys, whaleBuyUsd: Math.round(c.whales.buyUsd), whaleSells24h: c.whales.sells, whaleSellUsd: Math.round(c.whales.sellUsd),
    tradesBuys24h: c.flow.buys24h, tradesSells24h: c.flow.sells24h, tradesBuys1h: c.flow.buys1h, tradesSells1h: c.flow.sells1h,
    poolLiquidityUsd: Math.round(c.pool!.liquidityUsd), volume24hUsd: Math.round(c.pool!.volume24hUsd),
    tokenPremiumToSharePct: c.premiumPct === null ? null : Number(c.premiumPct.toFixed(2)),
  }));
  const system = "You explain on-chain trading activity in tokenized stocks (xStocks on Solana) to traders. Use ONLY the numbers given. For each stock write 1 or 2 plain sentences, under 45 words, on what this activity could mean for the token or for demand, for example crowding, one-sided flow, thin liquidity, or the token trading above or below the share. Compare whale trades by dollar amount, not count. Only quote numbers exactly as given. Never forecast a price or a direction, never use the words pressure, upward, downward, upside, downside, rise, fall, bullish, bearish or likely; a token below the share is at a discount, above it at a premium, written without a minus sign, never say what to buy or sell, no hype words, no em dashes. tokenPremiumToSharePct is null when the pool is too thin for its price to mean anything; then say only that the pool is too thin for its price to mean much. Never write field names. Reply as JSON: {\"notes\":[{\"stock\":\"NVDA\",\"text\":\"...\"}]}.";
  const user = JSON.stringify(facts);
  const tries: (() => Promise<string>)[] = [];
  if (process.env.GROQ_API_KEY) tries.push(async () => {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.GROQ_API_KEY}` }, signal: AbortSignal.timeout(40_000),
      body: JSON.stringify({ model: process.env.INSIGHTS_GROQ_MODEL ?? "openai/gpt-oss-120b", temperature: 0.2, max_completion_tokens: 4000, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
    if (!r.ok) throw new Error(`groq ${r.status}`);
    return ((await r.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? "";
  });
  if (process.env.GEMINI_API_KEY) tries.push(async () => {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.INSIGHTS_GEMINI_MODEL ?? "gemini-3.5-flash"}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! }, signal: AbortSignal.timeout(40_000),
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: "application/json" } }) });
    if (!r.ok) throw new Error(`gemini ${r.status}`);
    return ((await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] }).candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  });
  for (const t of tries) {
    notesStatus.tried++;
    try {
      const raw = await t();
      const j = JSON.parse(raw) as { notes?: { stock?: string; text?: string }[] };
      if (!j.notes?.length) notesStatus.errors.push(`no notes: ${raw.slice(0, 200)}`);
      const out = new Map<string, string>();
      for (const n of j.notes ?? []) {
        const f = facts.find((x) => x.stock.toUpperCase() === (n.stock ?? "").toUpperCase());
        const text = (n.text ?? "").replace(/\s+—\s+/g, ", ").replace(/-(\d[\d.]*%) (below|above|discount|premium)/g, "$1 $2").replace(/(?<![\d.,])\d{4,}(?![\d.,]*\d)/g, (m) => Number(m).toLocaleString("en-US")).trim();
        if (f && text && text.length < 400 && !BANNED.test(text) && !/[a-z][A-Z]|null|undefined/.test(text) && numbersCheck(text, f)) out.set(f.stock.toUpperCase(), text);
        else notesStatus.rejected.push(`${n.stock}: ${(n.text ?? "").slice(0, 160)}${n.text && BANNED.test(n.text) ? " [word]" : " [number]"}`);
      }
      if (out.size) return out;
    } catch (e) { notesStatus.errors.push((e instanceof Error ? e.message : String(e)).slice(0, 160)); console.error("[insights] model", e instanceof Error ? e.message : e); }
  }
  return new Map();
}

const usd0 = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
function ruleText(c: Insight): string {
  if (!c.pool) return c.leanWhy;
  const parts: string[] = [];
  const w = c.whales;
  if (w.buys + w.sells) parts.push(`${w.buys + w.sells} trade${w.buys + w.sells === 1 ? "" : "s"} of ${usd0(WHALE_USD)} or more in 24 hours: ${usd0(w.buyUsd)} bought, ${usd0(w.sellUsd)} sold.`);
  else parts.push(`No trades of ${usd0(WHALE_USD)} or more in 24 hours.`);
  if (c.premiumPct !== null && Math.abs(c.premiumPct) >= 0.3) parts.push(`The token trades ${Math.abs(c.premiumPct).toFixed(2)}% ${c.premiumPct > 0 ? "above" : "below"} the share.`);
  return parts.join(" ");
}

type Result = { at: number; whaleUsd: number; notes: { tried: number; failed: number; rejected: number }; cards: Insight[] };
let last: Result | null = null;
let building: Promise<Result> | null = null;

/** All cards. Returns the last build at once and rebuilds in the background once it is 10 minutes old. */
export async function insights(): Promise<Result> {
  const stale = !last || Date.now() / 1000 - last.at > 600;
  if (stale && !building) building = build().then((r) => (last = r)).finally(() => { building = null; });
  if (last) return last;
  return building!;
}

/** Builds once at boot and every 10 minutes, so no visitor waits for the chain. */
export function startInsights() {
  const g = globalThis as unknown as { __tokayInsights?: boolean };
  if (g.__tokayInsights) return;
  g.__tokayInsights = true;
  const run = () => insights().catch((e) => console.error("[insights]", e instanceof Error ? e.message : e));
  setTimeout(run, 5_000);
  setInterval(run, 600_000);
}

function build(): Promise<Result> {
  return (async () => {
    const cards: Insight[] = [];
    for (const u of UNDERLYINGS) cards.push(await one(u).catch(() => ({ ...u, pool: null, flow: { buys24h: 0, sells24h: 0, buys1h: 0, sells1h: 0, traders24h: null }, whales: { buys: 0, sells: 0, buyUsd: 0, sellUsd: 0, largest: null }, tokenUsd: null, shareUsd: null, premiumPct: null, lean: null, leanWhy: "Data unavailable right now.", contract: null, meaning: "", writtenBy: "rule" as const })));
    const notes = await explain(cards);
    for (const c of cards) { const n = notes.get(c.underlying.toUpperCase()); c.meaning = n ?? ruleText(c); c.writtenBy = n ? "model" : "rule"; }
    const activity = (c: Insight) => c.whales.buyUsd + c.whales.sellUsd + (c.pool?.volume24hUsd ?? 0) / 10;
    cards.sort((a, b) => activity(b) - activity(a));
    return { at: Math.floor(Date.now() / 1000), whaleUsd: WHALE_USD, notes: { tried: notesStatus.tried, failed: notesStatus.errors.length, rejected: notesStatus.rejected.length }, cards };
  })();
}
