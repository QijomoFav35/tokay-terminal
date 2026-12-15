/**
 * Would the pool have lost money selling these options? And are the odds honest?
 *
 *   npx tsx scripts/backtest-options.ts [--split 2026-10-01] [--expiries 1h,1d] [--vol-model seasonal|ewma] [--out proofs/options/pricing-replay.json]
 *
 * For each xStock with a Hyperliquid perp, at every hour:
 *   spot   = perp 1h close (the real-share price the product settles on)
 *   vol    = hour-of-week volatility of the perp over the prior 60 days, data up to that hour only
 *            (--vol-model ewma: EWMA of CoinGecko xStock or perp hourly closes; tested, odds off by 7-9 points)
 * the pool sells every listed contract (call and put, each strike on the grid, each
 * expiry 1h / 1d / 1w) at the quoted price, and later pays it out on the perp close
 * at expiry. The live product settles on a 30-minute TWAP; hourly closes are the
 * finest history available for the whole period, so they stand in for it here.
 *
 * Training months (before --split) are reported separately from the months after.
 * The ship gate is judged on the months after only.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HL_MAP } from "../packages/venues/src/index.js";
import { MARKETS } from "../packages/research/src/index.js";
import { quote, payoff, ewmaVol, seasonalVol, strikeGrid, capWidth, nextExpiry, DEFAULT_PARAMS, type Expiry, type Side } from "../packages/options/src/index.js";
import { history } from "./lib/history.js";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SPLIT = Math.floor(Date.parse(arg("split", "2026-10-01T00:00:00Z")) / 1000);
const OUT = arg("out", "proofs/options/pricing-replay.json");
const VOL_SOURCE = arg("vol-source", "perp");
const VOL_MODEL = arg("vol-model", "seasonal"); // "ewma" or "seasonal" (hour-of-week, on perp closes) // "coingecko" (xStock hourly) or "perp"
const VOL_LOOKBACK = 24 * 30; // hours of history fed to the EWMA
const EXPIRIES = arg("expiries", "1h,1d").split(",") as Expiry[];

async function perpHourly(coin: string, from: number, to: number): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for (let start = from; start < to; ) {
    const r = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: start * 1000, endTime: to * 1000 } }),
    });
    if (!r.ok) throw new Error(`Hyperliquid ${r.status} for ${coin}`);
    const c = (await r.json()) as { T: number; c: string }[];
    if (!c.length) break;
    for (const x of c) out.set(Math.round((x.T + 1) / 1000), Number(x.c));
    const last = Math.round((c[c.length - 1].T + 1) / 1000);
    if (last <= start || c.length < 5000) break;
    start = last;
  }
  return out;
}

type Row = {
  symbol: string; t: number; day: number; expiry: Expiry; side: Side; moneyness: string;
  collected: number; paid: number; maxPayout: number; pItm: number; itm: boolean; test: boolean;
  spot: number; strike: number; width: number; hours: number; vol: number;
};

/** Markup per expiry, chosen on training months only: the smallest that leaves the pool a
 * margin of at least 3% of premium with the 95% interval above zero. */
const CANDIDATES = [0.05, 0.075, 0.1, 0.125, 0.15, 0.175, 0.2, 0.25, 0.3];
function reprice(rows: Row[], markup: number): Row[] {
  const p = { ...DEFAULT_PARAMS, volFloor: Number(arg("vol-floor", String(DEFAULT_PARAMS.volFloor))), volMarkup: markup };
  return rows.map((r) => {
    const q = quote({ side: r.side, spot: r.spot, strike: r.strike, width: r.width, hoursToExpiry: r.hours, vol: r.vol }, p);
    return { ...r, collected: q.totalCost, pItm: q.probItm };
  });
}

const moneyBucket = (side: Side, strike: number, spot: number) => {
  const m = (strike / spot - 1) * (side === "call" ? 1 : -1); // >0 = out of the money
  return m > 0.035 ? "far OTM" : m > 0.005 ? "OTM" : m >= -0.005 ? "ATM" : "ITM";
};

function mean(a: number[]) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }

/** 95% interval for the mean pool result per contract, resampling whole days (contracts on one day move together). */
function dayBootstrap(rows: Row[], draws = 2000): [number, number] {
  const byDay = new Map<number, number[]>();
  for (const r of rows) (byDay.get(r.day) ?? byDay.set(r.day, []).get(r.day)!).push(r.collected - r.paid);
  const days = [...byDay.values()];
  if (days.length < 5) return [NaN, NaN];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
  const out: number[] = [];
  for (let i = 0; i < draws; i++) {
    let s = 0, n = 0;
    for (let j = 0; j < days.length; j++) { const d = days[Math.floor(rnd() * days.length)]; for (const v of d) { s += v; n++; } }
    out.push(s / n);
  }
  out.sort((a, b) => a - b);
  return [out[Math.floor(draws * 0.025)], out[Math.floor(draws * 0.975)]];
}

const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

function summarize(rows: Row[]) {
  const collected = rows.reduce((s, r) => s + r.collected, 0);
  const paid = rows.reduce((s, r) => s + r.paid, 0);
  const [lo, hi] = dayBootstrap(rows);
  return {
    contracts: rows.length,
    poolResultPerContractUsd: r4(mean(rows.map((r) => r.collected - r.paid))),
    ci95: [r4(lo), r4(hi)],
    poolMarginPctOfPremium: collected ? r4(((collected - paid) / collected) * 100) : null,
    worstDayUsdPerContract: r4(Math.min(...dayTotals(rows))),
  };
}

function dayTotals(rows: Row[]) {
  const m = new Map<number, number[]>();
  for (const r of rows) (m.get(r.day) ?? m.set(r.day, []).get(r.day)!).push(r.collected - r.paid);
  return [...m.values()].map(mean);
}

function calibration(rows: Row[]) {
  const edges = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001];
  return edges.slice(0, -1).map((lo, i) => {
    const b = rows.filter((r) => r.pItm >= lo && r.pItm < edges[i + 1]);
    return { bucket: `${Math.round(lo * 100)}-${Math.round(edges[i + 1] * 100)}%`, contracts: b.length,
      predictedPct: b.length ? r4(mean(b.map((r) => r.pItm)) * 100) : null,
      actualPct: b.length ? r4((b.filter((r) => r.itm).length / b.length) * 100) : null };
  });
}

async function main() {
  const to = Math.floor(Date.now() / 1000 / 3600) * 3600;
  const from = to - 220 * 86_400;
  const rows: Row[] = [];
  const coverage: Record<string, unknown> = {};
  for (const m of MARKETS.filter((x) => x.kind === "stock" && HL_MAP[x.symbol])) {
    const perp = await perpHourly(HL_MAP[m.symbol].coin, from, to);
    const tok = await history(m.coingeckoId, "hourly", from - VOL_LOOKBACK * 3600, to);
    const hours = [...perp.keys()].sort((a, b) => a - b);
    const perpPts = hours.map((h) => ({ t: h, p: perp.get(h)! }));
    let n = 0, skipped = 0;
    for (const t of hours) {
      const spot = perp.get(t)!;
      const closes = VOL_SOURCE === "perp"
        ? hours.filter((h) => h <= t && h > t - VOL_LOOKBACK * 3600).map((h) => perp.get(h)!)
        : tok.filter((c) => c.t <= t && c.t > t - VOL_LOOKBACK * 3600).map((c) => c.c);
      const ew = ewmaVol(closes);
      if (ew === null) { skipped++; continue; }
      for (const e of EXPIRIES) {
        const exp = nextExpiry(e, t);
        const vol = VOL_MODEL === "seasonal" ? seasonalVol(perpPts, t, exp) : ew;
        if (vol === null) { skipped++; continue; }
        const settle = perp.get(exp);
        if (settle === undefined) continue;
        // A move over 25% between quote and expiry is treated as a data break (split, bad print), and counted.
        if (Math.abs(settle / spot - 1) > 0.25) { skipped++; continue; }
        for (const strike of strikeGrid(spot)) for (const side of ["call", "put"] as Side[]) {
          const width = capWidth(strike);
          const q = quote({ side, spot, strike, width, hoursToExpiry: (exp - t) / 3600, vol });
          const paid = payoff(side, strike, width, settle);
          rows.push({ symbol: m.symbol, t, day: Math.floor(t / 86_400), expiry: e, side, moneyness: moneyBucket(side, strike, spot),
            collected: q.totalCost, paid, maxPayout: q.maxPayout, pItm: q.probItm, itm: paid > 0, test: t >= SPLIT,
            spot, strike, width, hours: (exp - t) / 3600, vol });
          n++;
        }
      }
    }
    coverage[m.symbol] = { contracts: n, hoursSkipped: skipped, firstHour: hours[0] ? new Date(hours[0] * 1000).toISOString() : null };
    console.log(m.symbol.padEnd(7), JSON.stringify(coverage[m.symbol]));
  }

  // Fit the markup per expiry on training months, then reprice every contract with it.
  const fitted: Record<string, { markup: number; trainingMarginPct: number | null; trainingCi95: number[] }> = {};
  const repriced: Row[] = [];
  for (const e of EXPIRIES) {
    const mine = rows.filter((r) => r.expiry === e);
    let chosen = CANDIDATES[CANDIDATES.length - 1];
    for (const mk of CANDIDATES) {
      const s = summarize(reprice(mine.filter((r) => !r.test), mk));
      if ((s.poolMarginPctOfPremium ?? -1) >= 3 && s.ci95[0] > 0) { chosen = mk; break; }
    }
    const tr = summarize(reprice(mine.filter((r) => !r.test), chosen));
    fitted[e] = { markup: chosen, trainingMarginPct: tr.poolMarginPctOfPremium, trainingCi95: tr.ci95 };
    for (const r of reprice(mine, chosen)) repriced.push(r);
    console.log("fitted", e, JSON.stringify(fitted[e]));
  }
  const firstPass = { overall: summarize(rows.filter((r) => r.test)), note: "flat 5-point markup, before fitting" };
  rows.length = 0; for (const r of repriced) rows.push(r);

  const split = (pred: (r: Row) => boolean) => ({ training: summarize(rows.filter((r) => !r.test && pred(r))), after: summarize(rows.filter((r) => r.test && pred(r))) });
  const after = rows.filter((r) => r.test);
  const byExpiry = Object.fromEntries(EXPIRIES.map((e) => [e, split((r) => r.expiry === e)]));
  const calib = calibration(after);
  const calibErr = Math.max(...calib.filter((c) => c.contracts >= 200).map((c) => Math.abs((c.predictedPct ?? 0) - (c.actualPct ?? 0))));
  const gate = {
    poolNonNegativeAfter: summarize(after).poolResultPerContractUsd >= 0,
    poolNonNegativeEachExpiryAfter: EXPIRIES.every((e) => byExpiry[e].after.poolResultPerContractUsd >= 0),
    maxCalibrationErrorPts: r4(calibErr),
    calibrationWithin5Pts: calibErr <= 5,
  };
  const report = {
    generatedAt: new Date().toISOString(),
    method: "Hourly replay. Spot and settlement: Hyperliquid perp 1h close. Volatility: hour-of-week variance (weekday/weekend x hour of day) of perp hourly returns over the prior 60 days, data up to the quote hour only. CoinGecko xStock hourly closes are loaded for the EWMA comparison and must exist for an hour to be quoted. Prices from packages/options with the parameters below. Pool result = premium + fee collected - payout. 95% intervals resample whole days.",
    params: DEFAULT_PARAMS,
    fittedMarkupByExpiry: fitted,
    firstPassAfterSplit: firstPass,
    splitAt: new Date(SPLIT * 1000).toISOString(),
    coverage,
    overall: split(() => true),
    byExpiry,
    bySide: { call: split((r) => r.side === "call"), put: split((r) => r.side === "put") },
    byMoneyness: Object.fromEntries(["far OTM", "OTM", "ATM", "ITM"].map((k) => [k, split((r) => r.moneyness === k)])),
    bySymbol: Object.fromEntries(Object.keys(coverage).map((s) => [s, split((r) => r.symbol === s)])),
    volSource: VOL_SOURCE,
    volModel: VOL_MODEL,
    calibrationTraining: calibration(rows.filter((r) => !r.test)),
    calibrationAfter: calib,
    shipGate: { ...gate, passed: gate.poolNonNegativeAfter && gate.poolNonNegativeEachExpiryAfter && gate.calibrationWithin5Pts },
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ overall: report.overall, byExpiry, gate: report.shipGate }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
