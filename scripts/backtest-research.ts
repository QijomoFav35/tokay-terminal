/**
 * Walk-forward replay of the research engine over CoinGecko history.
 *
 *   npx tsx scripts/backtest-research.ts [--from 2025-07-01] [--to now] [--step-hours 4] [--out proofs/backtest/research-replay.json]
 *
 * Needs COINGECKO_PRO_API_KEY. Raw candles are cached outside the repo
 * (TOKAY_CACHE_DIR, default ~/.tokay/cache) so reruns are fast and identical.
 * The report records the window, the rules, the engine version and a SHA-256
 * of the candles used for every market, so anyone can rerun and compare.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { MARKETS, SCHEMA_VERSION, replayMarket, summarize, type Candle, type ReplayTrade } from "../packages/research/src/index.js";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const KEY = process.env.COINGECKO_PRO_API_KEY;
if (!KEY) throw new Error("COINGECKO_PRO_API_KEY is not set");
const CACHE = process.env.TOKAY_CACHE_DIR ?? join(homedir(), ".tokay", "cache", "ohlc");
mkdirSync(CACHE, { recursive: true });

const DAY = 86_400;
const toUnix = (s: string) => (s === "now" ? Math.floor(Date.now() / 1000 / 3600) * 3600 : Math.floor(Date.parse(s) / 1000));
const START = toUnix(arg("from", "2025-07-01"));
const END = toUnix(arg("to", "now"));
const STEP_H = Number(arg("step-hours", "4"));
const OUT = arg("out", "proofs/backtest/research-replay.json");
const OOS_SHARE = 0.4;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function chunk(id: string, interval: "daily" | "hourly", from: number, to: number): Promise<Candle[]> {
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

async function history(id: string, interval: "daily" | "hourly", from: number, to: number): Promise<Candle[]> {
  const span = (interval === "daily" ? 180 : 31) * DAY;
  const all = new Map<number, Candle>();
  to = Math.min(to, Math.floor(Date.now() / 1000 / 3600) * 3600);
  for (let a = from; a < to; a += span) for (const c of await chunk(id, interval, a, Math.min(to, a + span))) all.set(c.t, c);
  return [...all.values()].sort((x, y) => x.t - y.t);
}

const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const round = (v: number | null, d = 3) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const tidy = (s: ReturnType<typeof summarize>) => ({
  ...s, winRate: round(s.winRate), avgR: round(s.avgR), totalR: round(s.totalR, 2), profitFactor: round(s.profitFactor, 2),
  maxDrawdownR: round(s.maxDrawdownR, 2), avgRCI95: s.avgRCI95 ? [round(s.avgRCI95[0]), round(s.avgRCI95[1])] : null,
});

async function main() {
  const split = START + Math.floor((END - START) * (1 - OOS_SHARE) / 3600) * 3600;
  const markets: Record<string, unknown>[] = [];
  const trades: ReplayTrade[] = [];
  let decisions = 0, noTrade = 0, unavailable = 0;
  for (const m of MARKETS) {
    const daily = await history(m.coingeckoId, "daily", START - 200 * DAY, END);
    const hourly = await history(m.coingeckoId, "hourly", START - 35 * DAY, END + 4 * DAY);
    const res = replayMarket(m, daily, hourly, { start: START, end: END, stepSecs: STEP_H * 3600 });
    decisions += res.decisions; noTrade += res.noTrade; unavailable += res.unavailable;
    trades.push(...res.trades);
    markets.push({
      symbol: m.symbol, kind: m.kind, coingeckoId: m.coingeckoId,
      candles: { daily: daily.length, hourly: hourly.length, firstHourly: hourly[0] ? new Date(hourly[0].t * 1000).toISOString() : null, sha256: sha({ daily, hourly }) },
      decisions: res.decisions, noTrade: res.noTrade, unavailable: res.unavailable, stats: tidy(summarize(res.trades)),
    });
    console.log(`${m.symbol.padEnd(7)} decisions ${String(res.decisions).padStart(5)}  setups ${String(res.trades.length).padStart(4)}  filled ${summarize(res.trades).trades}  avgR ${round(summarize(res.trades).avgR)}`);
  }
  const by = (f: (t: ReplayTrade) => boolean) => tidy(summarize(trades.filter(f)));
  let commit = "unknown";
  try { commit = execSync("git rev-parse --short HEAD").toString().trim(); } catch { /* not a checkout */ }
  const report = {
    kind: "tokay.research-replay",
    generatedAt: new Date().toISOString(),
    engine: { schemaVersion: SCHEMA_VERSION, commit, roundTripCostPct: 0.2, minNetRR: 1.5, horizonDays: 3 },
    window: { from: new Date(START * 1000).toISOString(), to: new Date(END * 1000).toISOString(), stepHours: STEP_H, outOfSampleFrom: new Date(split * 1000).toISOString() },
    rules: [
      "At each decision time the engine sees only CoinGecko candles that had closed by then (candles are stamped at close).",
      "Immediate long/short fills at the decision price; a conditional setup fills only when a later hour trades into the entry band, at the band's near edge or the open if beyond it.",
      "Exit at the nearest published target or the stop. An hour touching both counts as the stop; a gapped stop exits at the open; the fill hour never books a target.",
      "Unfilled at expiry: no trade. Still open at expiry: exit at the last close before expiry.",
      "R is net of the engine's 0.2% round-trip cost. One setup per market at a time.",
      "Perps are not replayed (CoinGecko /derivatives has no history); the live engine also uses them for tokenized stocks.",
    ],
    totals: { decisions, noTrade, unavailable, setups: trades.length },
    overall: by(() => true),
    inSample: by((t) => t.decidedAt < split),
    outOfSample: by((t) => t.decidedAt >= split),
    bySide: { long: by((t) => t.side === "long"), short: by((t) => t.side === "short") },
    byKind: { stock: by((t) => t.kind === "stock"), crypto: by((t) => t.kind === "crypto") },
    byEntry: { immediate: by((t) => !t.conditional), conditional: by((t) => t.conditional) },
    markets,
    trades: trades.map((t) => ({ ...t, entry: t.entry, r: round(t.r) })),
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 1) + "\n");
  console.log("\noverall", JSON.stringify(report.overall));
  console.log("in-sample", JSON.stringify(report.inSample));
  console.log("out-of-sample", JSON.stringify(report.outOfSample));
  console.log(`\nwrote ${OUT}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
