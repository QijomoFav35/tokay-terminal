/**
 * Strategy v2: pick parameters on the earlier part of the history, judge them
 * on the later part they never saw, and compare with v1 on the same split.
 *
 *   npx tsx scripts/tune-v2.ts [--from 2025-07-01] [--to now] [--out proofs/backtest/strategy-v2.json]
 *
 * Selection rule (fixed before looking at out-of-sample numbers): among
 * variants with at least 150 in-sample trades, the highest in-sample average R.
 * The report also counts how many variants made money out of sample, so a lucky
 * pick is visible.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { execSync } from "node:child_process";
import { MARKETS, replayMarket, replayMarketV2, summarize, type Candle, type Pattern, type ReplayTrade, type V2Params } from "../packages/research/src/index.js";
import { history, toUnix } from "./lib/history.js";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const DAY = 86_400;
const START = toUnix(arg("from", "2025-07-01"));
const END = toUnix(arg("to", "now"));
const OUT = arg("out", "proofs/backtest/strategy-v2.json");
const SPLIT = START + Math.floor(((END - START) * 0.6) / 3600) * 3600;

const PATTERNS: Pattern[][] = [["engulf", "pin"], ["break"], ["engulf", "pin", "break"]];
const grid: V2Params[] = [];
for (const patterns of PATTERNS) for (const rr of [1.5, 2, 2.5]) for (const horizonDays of [3, 5]) for (const trendFilter of [true, false]) grid.push({ patterns, rr, horizonDays, trendFilter });

const round = (v: number | null, d = 3) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const brief = (t: ReplayTrade[]) => { const s = summarize(t); return { trades: s.trades, winRate: round(s.winRate), avgR: round(s.avgR), totalR: round(s.totalR, 1), profitFactor: round(s.profitFactor, 2), maxDrawdownR: round(s.maxDrawdownR, 1), avgRCI95: s.avgRCI95 ? [round(s.avgRCI95[0]), round(s.avgRCI95[1])] : null, outcomes: s.outcomes }; };
const label = (p: V2Params) => `${p.patterns.join("+")} rr${p.rr} h${p.horizonDays}d ${p.trendFilter ? "trend" : "any"}`;

async function main() {
  const data: { m: (typeof MARKETS)[number]; daily: Candle[]; hourly: Candle[] }[] = [];
  for (const m of MARKETS) data.push({ m, daily: await history(m.coingeckoId, "daily", START - 200 * DAY, END), hourly: await history(m.coingeckoId, "hourly", START - 35 * DAY, END + 6 * DAY) });

  const v1: ReplayTrade[] = [];
  for (const d of data) v1.push(...replayMarket(d.m, d.daily, d.hourly, { start: START, end: END }).trades);

  const results = grid.map((params) => {
    const trades: ReplayTrade[] = [];
    for (const d of data) trades.push(...replayMarketV2(d.m, d.daily, d.hourly, { start: START, end: END, params }).trades);
    const is = trades.filter((t) => t.decidedAt < SPLIT), oos = trades.filter((t) => t.decidedAt >= SPLIT);
    return { params, label: label(params), is: brief(is), oos: brief(oos), trades };
  });
  const eligible = results.filter((r) => r.is.trades >= 150).sort((a, b) => (b.is.avgR ?? -9) - (a.is.avgR ?? -9));
  const chosen = eligible[0];
  for (const r of results) console.log(`${r.label.padEnd(34)} IS n=${String(r.is.trades).padStart(4)} avgR ${String(r.is.avgR).padStart(7)} | OOS n=${String(r.oos.trades).padStart(4)} avgR ${String(r.oos.avgR).padStart(7)} CI ${JSON.stringify(r.oos.avgRCI95)}`);
  const v1IS = brief(v1.filter((t) => t.decidedAt < SPLIT)), v1OOS = brief(v1.filter((t) => t.decidedAt >= SPLIT));
  const oosPositive = results.filter((r) => (r.oos.avgR ?? 0) > 0).length;
  console.log(`\nv1  IS ${JSON.stringify(v1IS)}\nv1 OOS ${JSON.stringify(v1OOS)}`);
  console.log(`\nchosen on in-sample: ${chosen?.label}\n  IS  ${JSON.stringify(chosen?.is)}\n  OOS ${JSON.stringify(chosen?.oos)}\nvariants positive out of sample: ${oosPositive}/${results.length}`);

  let commit = "unknown"; try { commit = execSync("git rev-parse --short HEAD").toString().trim(); } catch { /* not a checkout */ }
  const report = {
    kind: "tokay.strategy-v2-tuning", generatedAt: new Date().toISOString(), commit,
    window: { from: new Date(START * 1000).toISOString(), to: new Date(END * 1000).toISOString(), outOfSampleFrom: new Date(SPLIT * 1000).toISOString() },
    selection: "Among variants with at least 150 in-sample trades, the highest in-sample average R. Out-of-sample numbers played no part in the choice.",
    v1: { inSample: v1IS, outOfSample: v1OOS },
    chosen: chosen ? { params: chosen.params, label: chosen.label, inSample: chosen.is, outOfSample: chosen.oos } : null,
    variantsPositiveOutOfSample: `${oosPositive}/${results.length}`,
    grid: results.map((r) => ({ label: r.label, params: r.params, inSample: r.is, outOfSample: r.oos })),
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 1) + "\n");
  console.log(`wrote ${OUT}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
