/**
 * Does buying a tokenized stock above its fair value cost the buyer?
 *
 *   npx tsx scripts/backtest-fair-value.ts [--hours 24] [--out proofs/backtest/fair-value.json]
 *
 * For each xStock with an exact Hyperliquid perp, every hour where both prices
 * exist: premium = xStock close (CoinGecko hourly, stamped at close) / perp
 * close (Hyperliquid 1h candle closing at the same time) - 1.
 * Then, `hours` later: how much of the premium is left, and how the token did
 * against the perp. A buyer at a premium loses whatever part of it closes.
 * Hours where the two prices are more than 15% apart are treated as data
 * breaks (splits, bad prints), excluded, and counted.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HL_MAP } from "../packages/venues/src/index.js";
import { MARKETS, type Candle } from "../packages/research/src/index.js";
import { history } from "./lib/history.js";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const H = Number(arg("hours", "24"));
const OUT = arg("out", "proofs/backtest/fair-value.json");
const THRESH = 0.5;

async function perpHourly(coin: string, from: number, to: number): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for (let start = from; start < to; ) {
    const r = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: start * 1000, endTime: to * 1000 } }),
    });
    if (!r.ok) throw new Error(`Hyperliquid ${r.status} for ${coin}`);
    const c = (await r.json()) as { t: number; T: number; c: string }[];
    if (!c.length) break;
    for (const x of c) out.set(Math.round((x.T + 1) / 1000), Number(x.c)); // keyed by close time
    const last = Math.round((c[c.length - 1].T + 1) / 1000);
    if (last <= start || c.length < 5000) break;
    start = last;
  }
  return out;
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r4 = (v: number | null) => (v === null ? null : Math.round(v * 10_000) / 10_000);

async function main() {
  const to = Math.floor(Date.now() / 1000 / 3600) * 3600;
  const from = to - 220 * 86_400;
  type Obs = { symbol: string; t: number; prem: number; premLater: number; tokenRet: number; perpRet: number };
  const obs: Obs[] = [];
  const perSymbol: Record<string, unknown> = {};
  for (const m of MARKETS.filter((x) => x.kind === "stock" && HL_MAP[x.symbol])) {
    const perp = await perpHourly(HL_MAP[m.symbol].coin, from, to);
    const tok: Candle[] = await history(m.coingeckoId, "hourly", from, to);
    const tokAt = new Map(tok.map((c) => [c.t, c.c]));
    let breaks = 0, n = 0;
    for (const [t, tc] of tokAt) {
      const pc = perp.get(t), tl = tokAt.get(t + H * 3600), pl = perp.get(t + H * 3600);
      if (!pc || !tl || !pl) continue;
      const prem = (tc / pc - 1) * 100, premLater = (tl / pl - 1) * 100;
      if (Math.abs(prem) > 15 || Math.abs(premLater) > 15) { breaks++; continue; }
      obs.push({ symbol: m.symbol, t, prem, premLater, tokenRet: (tl / tc - 1) * 100, perpRet: (pl / pc - 1) * 100 });
      n++;
    }
    const mine = obs.filter((o) => o.symbol === m.symbol);
    perSymbol[m.symbol] = { hours: n, dataBreaksExcluded: breaks, firstHour: mine[0] ? new Date(Math.min(...mine.map((o) => o.t)) * 1000).toISOString() : null, overpricedHours: mine.filter((o) => o.prem > THRESH).length, avgAbsPremiumPct: r4(mean(mine.map((o) => Math.abs(o.prem)))) };
    console.log(m.symbol.padEnd(7), JSON.stringify(perSymbol[m.symbol]));
  }
  const bucket = (f: (o: Obs) => boolean) => {
    const b = obs.filter(f);
    return {
      hours: b.length,
      avgPremiumPct: r4(mean(b.map((o) => o.prem))),
      avgPremiumAfterPct: r4(mean(b.map((o) => o.premLater))),
      avgPremiumClosedPct: r4(mean(b.map((o) => o.prem - o.premLater))),
      avgTokenReturnPct: r4(mean(b.map((o) => o.tokenRet))),
      avgTokenMinusPerpPct: r4(mean(b.map((o) => o.tokenRet - o.perpRet))),
      shareWherePremiumShrankPct: b.length ? r4((b.filter((o) => o.premLater < o.prem).length / b.length) * 100) : null,
    };
  };
  const report = {
    kind: "tokay.fair-value-test",
    generatedAt: new Date().toISOString(),
    method: `Premium = xStock CoinGecko hourly close / Hyperliquid perp hourly close - 1, matched by close time. Measured again ${H} hours later. Hours with the two prices more than 15% apart are excluded as data breaks. Hourly observations overlap, so they are not independent samples.`,
    thresholdPct: THRESH,
    horizonHours: H,
    overpriced: bucket((o) => o.prem > THRESH),
    overpricedWithoutAMDx: bucket((o) => o.prem > THRESH && o.symbol !== "AMDx"),
    overpricedBySymbol: Object.fromEntries([...new Set(obs.map((o) => o.symbol))].map((sym) => [sym, bucket((o) => o.symbol === sym && o.prem > THRESH)])),
    fair: bucket((o) => Math.abs(o.prem) <= THRESH),
    discount: bucket((o) => o.prem < -THRESH),
    perSymbol,
  };
  console.log("\nwithout AMDx", JSON.stringify(report.overpricedWithoutAMDx));
  for (const [k, v] of Object.entries(report.overpricedBySymbol)) if ((v as { hours: number }).hours) console.log(k.padEnd(7), JSON.stringify(v));
  console.log("\noverpriced", JSON.stringify(report.overpriced), "\nfair", JSON.stringify(report.fair), "\ndiscount", JSON.stringify(report.discount));
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 1) + "\n");
  console.log(`wrote ${OUT}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
