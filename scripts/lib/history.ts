/** CoinGecko OHLC history, fetched in chunks and cached outside the repo. Shared by the replay scripts. */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Candle } from "../../packages/research/src/index.js";

const DAY = 86_400;
export const KEY = process.env.COINGECKO_PRO_API_KEY;
if (!KEY) throw new Error("COINGECKO_PRO_API_KEY is not set");
const CACHE = process.env.TOKAY_CACHE_DIR ?? join(homedir(), ".tokay", "cache", "ohlc");
mkdirSync(CACHE, { recursive: true });
export const toUnix = (s: string) => (s === "now" ? Math.floor(Date.now() / 1000 / 3600) * 3600 : Math.floor(Date.parse(s) / 1000));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function chunk(id: string, interval: "daily" | "hourly", from: number, to: number): Promise<Candle[]> {
  const file = join(CACHE, `${id}-${interval}-${from}-${to}.json`);
  // A chunk that ends in the past never changes; the newest one is refetched.
  if (existsSync(file) && to < Date.now() / 1000 - 2 * 3600) return JSON.parse(readFileSync(file, "utf8"));
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://pro-api.coingecko.com/api/v3/coins/${id}/ohlc/range?vs_currency=usd&from=${from}&to=${to}&interval=${interval}`, {
      headers: { "x-cg-pro-api-key": KEY! }, signal: AbortSignal.timeout(30_000),
    });
    if (r.status === 429 && attempt < 5) { await sleep(2000 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error(`CoinGecko ${r.status} for ${id} ${interval} ${from}`);
    const rows = (await r.json()) as [number, number, number, number, number][];
    const c = (Array.isArray(rows) ? rows : [])
      .map(([ms, o, h, l, cl]) => ({ t: Math.floor(ms / 1000), o, h, l, c: cl }))
      .filter((x) => [x.o, x.h, x.l, x.c].every((v) => Number.isFinite(v) && v > 0));
    writeFileSync(file, JSON.stringify(c));
    return c;
  }
}

export async function history(id: string, interval: "daily" | "hourly", from: number, to: number): Promise<Candle[]> {
  const span = (interval === "daily" ? 180 : 31) * DAY;
  const all = new Map<number, Candle>();
  to = Math.min(to, Math.floor(Date.now() / 1000 / 3600) * 3600);
  for (let a = from; a < to; a += span) for (const c of await chunk(id, interval, a, Math.min(to, a + span))) all.set(c.t, c);
  return [...all.values()].sort((x, y) => x.t - y.t);
}

