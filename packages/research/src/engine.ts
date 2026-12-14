/**
 * Research engine: evidence in, a typed setup out. Each result answers:
 *   1. What is happening with this asset? (analysis)
 *   2. Is there a trade worth taking? (decision, including no_trade)
 *   3. If yes, where are entry, stop and targets, and why? (setup + reasons)
 * Then an independent auditor re-checks freshness, arithmetic, contradictions,
 * liquidity and reward/risk, and can downgrade or reject the setup.
 * No model is involved here: every number is computed from CoinGecko data.
 */
import { createHash } from "node:crypto";
import { regime } from "@tokay/backtest";
import { atr, last, levels, rsi, round, trend, type Level, type Trend } from "./indicators.js";
import type { Evidence } from "./data.js";
import { gateTargets, levelsOrdered, netRRDisplay } from "./rr.js";

export const SCHEMA_VERSION = "1.1";

export type Decision = "long" | "short" | "conditional_long" | "conditional_short" | "no_trade" | "unavailable";

/**
 * One shared readiness state, kept separate from direction (decision) and from
 * any one trader's sizing. Every surface (counts, API, detail, sealing) uses it.
 *   ready       - long or short, and the auditor approved with no warnings
 *   wait        - a setup exists but something must change first: a trigger,
 *                 a confirmation, or a warning such as the US session being shut
 *   skip        - no setup qualified, or the auditor rejected it
 *   unavailable - required data was missing
 */
export type Eligibility = "ready" | "wait" | "skip" | "unavailable";

/** Direction only: what the research leans toward, independent of readiness. */
export type Direction = "long" | "short" | "none";

export function directionOf(r: Pick<Research, "decision">): Direction {
  return r.decision === "long" || r.decision === "conditional_long" ? "long" : r.decision === "short" || r.decision === "conditional_short" ? "short" : "none";
}

/**
 * Derives eligibility from the decision and the audit, so it also works for
 * snapshots sealed before the field existed.
 */
export function eligibilityOf(r: Pick<Research, "decision" | "auditor" | "setup">): { state: Eligibility; reasons: string[] } {
  if (r.decision === "unavailable") {
    const failed = r.auditor.findings.filter((f) => f.status === "fail").map((f) => `${f.check}: ${f.detail}`);
    return { state: "unavailable", reasons: failed.length ? failed : ["Required market data was missing."] };
  }
  if (r.decision === "no_trade" || !r.setup || r.auditor.verdict === "rejected") {
    const failed = r.auditor.findings.filter((f) => f.status === "fail").map((f) => `${f.check}: ${f.detail}`);
    return { state: "skip", reasons: failed.length ? failed : ["No setup met the rules."] };
  }
  const reasons: string[] = [];
  if (r.decision.startsWith("conditional")) reasons.push(`Waiting for ${r.setup.trigger}.`);
  for (const f of r.auditor.findings) if (f.status === "warn") reasons.push(`${f.check}: ${f.detail}`);
  if (r.auditor.verdict === "conditional" && !reasons.length) reasons.push("The auditor marked this setup conditional.");
  return reasons.length ? { state: "wait", reasons } : { state: "ready", reasons: ["Every audit check passed."] };
}

export interface Target {
  /** Original label in distance order (T1 nearest). Kept when a nearer target is rejected: never relabelled. */
  label?: string;
  price: number;
  basis: string; // e.g. "resistance (3 touches)" or "2R measured move"
  netRR: number; // net reward / net risk at the entry midpoint, after assumed costs
}

export interface Finding {
  check: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface Research {
  schema_version: string;
  setup_id: string;
  symbol: string;
  name: string;
  kind: "stock" | "crypto";
  as_of: string; // ISO UTC
  as_of_unix: number;
  timeframe: "swing (daily context, hourly structure)";
  decision: Decision;
  reference_price: number;
  currency: "USD";
  setup: null | {
    entry_low: number;
    entry_high: number;
    trigger: string;
    stop_loss: number;
    targets: Target[];
    invalidation: string;
    expires_at: string;
    expires_unix: number;
  };
  analysis: {
    summary: string;
    daily: { trend: Trend; close: number; ema20: number; ema50: number; rsi14: number; atr14: number; atrPct: number };
    hourly: { trend: Trend; close: number; ema20: number; ema50: number; rsi14: number; atr14: number };
    supports: { price: number; touches: number }[];
    resistances: { price: number; touches: number }[];
    change24hPct: number | null;
    volume24hUsd: number | null;
    session: string;
    perps: { venue: string; usd: number; basisPct: number; fundingRate: number | null }[];
  };
  reasons: string[];
  /** Targets that failed the exact gate or the level order, with their original labels and why. */
  rejected_targets?: (Target & { reason: string })[];
  auditor: { verdict: "approved" | "conditional" | "rejected"; findings: Finding[] };
  assumptions: { roundTripCostPct: number; minNetRR: number };
  missing_data: string[];
  evidence: { endpoint: string; fetchedAt: string; points?: number; lastPointAt?: string }[];
  source: "CoinGecko API";
  /** Shared readiness; see eligibilityOf. Snapshots before schema 1.1 lack it: derive it. */
  eligibility: Eligibility;
  eligibility_reasons: string[];
  /** True whenever eligibility is wait: something must change before acting. */
  confirmation_required: boolean;
  execution_authorized: false;
  disclaimer: string;
}

export interface EngineOptions {
  now?: number;
  roundTripCostPct?: number; // assumed fees + slippage, both legs
  minNetRR?: number;
  horizonDays?: number;
}

const iso = (t: number) => new Date(t * 1000).toISOString();

function px(v: number): number {
  // Price precision that scales with the price itself.
  return v >= 1000 ? round(v, 2) : v >= 1 ? round(v, 3) : round(v, 6);
}

export function analyze(ev: Evidence, opts: EngineOptions = {}): Research {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const cost = (opts.roundTripCostPct ?? 0.2) / 100;
  const minRR = opts.minNetRR ?? 1.5;
  const horizonDays = opts.horizonDays ?? 3;
  const m = ev.market;
  const D = ev.daily.data, H = ev.hourly.data;
  const price = ev.quote.data.usd;
  const missing: string[] = [];
  const reasons: string[] = [];
  const findings: Finding[] = [];

  const evidence = [
    { endpoint: ev.daily.endpoint, fetchedAt: iso(ev.daily.fetchedAt), points: D.length, lastPointAt: D.length ? iso(last(D).t) : undefined },
    { endpoint: ev.hourly.endpoint, fetchedAt: iso(ev.hourly.fetchedAt), points: H.length, lastPointAt: H.length ? iso(last(H).t) : undefined },
    { endpoint: ev.quote.endpoint, fetchedAt: iso(ev.quote.fetchedAt), lastPointAt: iso(ev.quote.data.time) },
    ...(ev.perps ? [{ endpoint: ev.perps.endpoint, fetchedAt: iso(ev.perps.fetchedAt) }] : []),
  ];

  const base = {
    schema_version: SCHEMA_VERSION, symbol: m.symbol, name: m.name, kind: m.kind,
    as_of: iso(now), as_of_unix: now, timeframe: "swing (daily context, hourly structure)" as const,
    reference_price: px(price), currency: "USD" as const, source: "CoinGecko API" as const,
    assumptions: { roundTripCostPct: (opts.roundTripCostPct ?? 0.2), minNetRR: minRR },
    evidence, execution_authorized: false as const,
    disclaimer: "Research, not investment advice. Levels are proposals computed from CoinGecko data, not orders. Paper record only.",
  };

  // ---- data sufficiency and freshness (auditor, part 1) ----
  if (D.length < 60) missing.push(`daily history: ${D.length} candles, need 60`);
  if (H.length < 60) missing.push(`hourly history: ${H.length} candles, need 60`);
  const quoteAge = now - ev.quote.data.time;
  const hourlyAge = H.length ? now - last(H).t : Infinity;
  const dailyAge = D.length ? now - last(D).t : Infinity;
  findings.push({ check: "Live price freshness", status: quoteAge <= 600 ? "pass" : "fail", detail: `CoinGecko price is ${quoteAge}s old (limit 600s)` });
  findings.push({ check: "Hourly candles freshness", status: hourlyAge <= 3 * 3600 ? "pass" : "fail", detail: `last hourly candle opened ${Math.round(hourlyAge / 60)} min ago` });
  findings.push({ check: "Daily candles freshness", status: dailyAge <= 3 * 86_400 ? "pass" : "fail", detail: `last daily candle opened ${round(dailyAge / 3600, 1)} h ago` });
  if (missing.length || findings.some((f) => f.status === "fail")) {
    return {
      ...base, setup_id: idFor(m.symbol, now, "unavailable"), decision: "unavailable", setup: null,
      analysis: emptyAnalysis(price, ev, now),
      reasons: ["Required data is missing or stale, so no setup is produced."],
      auditor: { verdict: "rejected", findings }, missing_data: missing,
      eligibility: "unavailable",
      eligibility_reasons: [...missing.map((x) => `Missing: ${x}`), ...findings.filter((f) => f.status === "fail").map((f) => `${f.check}: ${f.detail}`)],
      confirmation_required: false,
    };
  }

  // ---- 1. what is happening ----
  const dc = D.map((x) => x.c), hc = H.map((x) => x.c);
  // Use the live price as the latest close so indicators reflect now.
  dc[dc.length - 1] = price;
  hc[hc.length - 1] = price;
  const dT = trend(dc), hT = trend(hc);
  const dRsi = last(rsi(dc)), hRsi = last(rsi(hc));
  const dAtr = last(atr(D)), hAtr = last(atr(H));
  const lv = levels(D, price, 0.5 * dAtr);
  const supports = lv.filter((l) => l.kind === "support").sort((a, b) => b.price - a.price);
  const resistances = lv.filter((l) => l.kind === "resistance").sort((a, b) => a.price - b.price);
  const session = m.kind === "crypto" ? "24/7 market" : sessionText(regime(now));
  const perps = (ev.perps?.data ?? []).map((p) => ({ venue: p.venue, usd: p.usd, basisPct: round((p.usd / price - 1) * 100, 3), fundingRate: p.fundingRate === null ? null : round(p.fundingRate, 6) }));

  const analysis: Research["analysis"] = {
    summary: "",
    daily: { trend: dT.trend, close: px(price), ema20: px(dT.ema20), ema50: px(dT.ema50), rsi14: round(dRsi, 1), atr14: px(dAtr), atrPct: round((dAtr / price) * 100, 2) },
    hourly: { trend: hT.trend, close: px(price), ema20: px(hT.ema20), ema50: px(hT.ema50), rsi14: round(hRsi, 1), atr14: px(hAtr) },
    supports: supports.slice(0, 3).map((l) => ({ price: px(l.price), touches: l.touches })),
    resistances: resistances.slice(0, 3).map((l) => ({ price: px(l.price), touches: l.touches })),
    change24hPct: ev.quote.data.change24hPct === null ? null : round(ev.quote.data.change24hPct, 2),
    volume24hUsd: ev.quote.data.volume24hUsd === null ? null : Math.round(ev.quote.data.volume24hUsd),
    session, perps,
  };
  analysis.summary = summarize(m.name, analysis);

  // ---- 2. is there a trade? ----
  let decision: Decision = "no_trade";
  let side: "long" | "short" | null = null;
  let conditional = false;
  let trigger = "";
  const ext = (price - dT.ema20) / dAtr; // distance from daily EMA20 in ATRs

  if (dT.trend === "up") {
    side = "long";
    reasons.push(`Daily trend is up: price ${px(price)} is above EMA20 ${px(dT.ema20)}, which is above EMA50 ${px(dT.ema50)} and rising.`);
    if (hT.trend === "down") {
      conditional = true;
      trigger = `an hourly close back above the hourly EMA20 (${px(hT.ema20)})`;
      reasons.push(`Hourly structure is down against the daily trend, so the long waits for ${trigger}.`);
    } else reasons.push(`Hourly structure (${hT.trend}) does not contradict the daily trend.`);
  } else if (dT.trend === "down") {
    side = "short";
    reasons.push(`Daily trend is down: price ${px(price)} is below EMA20 ${px(dT.ema20)}, which is below EMA50 ${px(dT.ema50)} and falling.`);
    if (hT.trend === "up") {
      conditional = true;
      trigger = `an hourly close back below the hourly EMA20 (${px(hT.ema20)})`;
      reasons.push(`Hourly structure is up against the daily trend, so the short waits for ${trigger}.`);
    } else reasons.push(`Hourly structure (${hT.trend}) does not contradict the daily trend.`);
  } else {
    const nearS = supports[0] && (price - supports[0].price) <= 0.5 * dAtr;
    const nearR = resistances[0] && (resistances[0].price - price) <= 0.5 * dAtr;
    if (nearS && hRsi < 35) {
      side = "long"; conditional = true;
      trigger = `an hourly close above ${px(price + 0.25 * hAtr)} confirming a bounce from support ${px(supports[0].price)}`;
      reasons.push(`Daily is range-bound; price sits on support ${px(supports[0].price)} (${supports[0].touches} touches) with hourly RSI ${round(hRsi, 1)} oversold.`);
    } else if (nearR && hRsi > 65) {
      side = "short"; conditional = true;
      trigger = `an hourly close below ${px(price - 0.25 * hAtr)} confirming rejection at resistance ${px(resistances[0].price)}`;
      reasons.push(`Daily is range-bound; price sits under resistance ${px(resistances[0].price)} (${resistances[0].touches} touches) with hourly RSI ${round(hRsi, 1)} overbought.`);
    } else {
      reasons.push(`Daily trend is a range (price ${px(price)}, EMA20 ${px(dT.ema20)}, EMA50 ${px(dT.ema50)}) and price is not at a tested edge, so there is no edge here.`);
    }
  }

  let setup: Research["setup"] = null;
  let fallbackOnly = false;
  let rejectedTargets: (Target & { reason: string })[] = [];
  if (side) {
    const dir = side === "long" ? 1 : -1;
    let lo: number, hi: number;
    if (Math.abs(ext) > 2) {
      // Extended: do not chase; wait for a pullback to the daily EMA20 area.
      conditional = true;
      lo = dT.ema20 - 0.25 * dAtr;
      hi = dT.ema20 + 0.25 * dAtr;
      trigger = trigger || `a pullback into ${px(lo)}-${px(hi)} (daily EMA20 area)`;
      reasons.push(`Price is ${round(Math.abs(ext), 1)} daily ATRs from EMA20, too extended to chase; the entry is a pullback to the EMA20 area.`);
    } else if (side === "long") {
      lo = price - 0.3 * dAtr; hi = price;
    } else {
      lo = price; hi = price + 0.3 * dAtr;
    }
    const mid = (lo + hi) / 2;

    // Stop beyond the nearest structural level, at least 1 and at most 3 daily ATRs from the entry midpoint.
    const struct: Level | undefined = side === "long" ? supports.find((s) => s.price < lo) : resistances.find((r) => r.price > hi);
    let stop: number, stopBasis: string;
    if (struct && Math.abs(mid - struct.price) + 0.25 * dAtr <= 2 * dAtr) {
      stop = struct.price - dir * 0.25 * dAtr;
      stopBasis = `beyond ${side === "long" ? "support" : "resistance"} ${px(struct.price)} (${struct.touches} touches) plus 0.25 ATR`;
    } else {
      stop = mid - dir * 1.5 * dAtr;
      stopBasis = "1.5 daily ATRs from the entry midpoint (no tested level within 2 ATRs)";
    }
    if (Math.abs(mid - stop) < dAtr) {
      stop = mid - dir * dAtr;
      stopBasis = "1 daily ATR from the entry midpoint (the nearest level was too tight)";
    }
    reasons.push(`Stop ${px(stop)}: ${stopBasis}.`);

    const risk = Math.abs(mid - stop) + cost * mid;
    // A target only counts if price can plausibly travel there before the setup expires.
    const reach = 1.5 * dAtr * Math.sqrt(horizonDays);
    const inReach = (t: number) => Math.abs(t - mid) <= reach;
    const netRR = (t: number) => round((Math.abs(t - mid) - cost * mid) / risk, 2);
    const levelsBeyond = (side === "long" ? resistances.filter((r) => r.price > hi) : supports.filter((s) => s.price < lo))
      .filter((l) => Math.abs(l.price - mid) >= Math.abs(mid - stop) && inReach(l.price));
    const targets: Target[] = levelsBeyond.slice(0, 2).map((l) => ({
      price: px(l.price), basis: `${side === "long" ? "resistance" : "support"} (${l.touches} touch${l.touches === 1 ? "" : "es"})`, netRR: netRR(l.price),
    }));
    for (const r of [2, 3]) {
      if (targets.length >= 2) break;
      const t = mid + dir * r * Math.abs(mid - stop);
      if (inReach(t) && !targets.some((x) => Math.abs(x.price - t) < 0.25 * dAtr)) targets.push({ price: px(t), basis: `${r}R measured move (no tested level there)`, netRR: netRR(t) });
    }
    let onlyFallback = false;
    if (!targets.length) {
      // Nothing reachable: report the edge of the reach only to explain the rejection; it can never qualify a setup.
      const t = mid + dir * reach;
      targets.push({ price: px(t), basis: `edge of the ${horizonDays}-day reach (${round(reach / dAtr, 1)} ATR), not a target`, netRR: netRR(t) });
      onlyFallback = true;
    }
    targets.sort((a, b) => dir * (a.price - b.price));

    // Gate each target on its own, exactly, using the published (rounded) levels.
    // A further target can never qualify a nearer one: targets below the minimum
    // are dropped and named, never published.
    const eLo = px(Math.min(lo, hi)), eHi = px(Math.max(lo, hi)), sPub = px(stop);
    const costBps = cost * 10_000;
    const rrIn = (t: number) => ({ side: side!, entryLow: eLo, entryHigh: eHi, stop: sPub, target: t, costBps });
    let passing: Target[] = [];
    if (!onlyFallback) {
      const g = gateTargets(side, eLo, eHi, sPub, targets, costBps, minRR);
      passing = g.passing;
      rejectedTargets = g.rejected;
    } else for (const t of targets) t.netRR = netRRDisplay(rrIn(t.price));
    for (const t of rejectedTargets) reasons.push(`${t.label} ${px(t.price)} (${t.basis}) rejected: ${t.reason}.`);
    const published = passing.length ? passing : targets; // when nothing passes, keep the candidates only to explain the rejection

    fallbackOnly = onlyFallback || passing.length === 0;
    const expires = now + horizonDays * 86_400;
    setup = {
      entry_low: eLo, entry_high: eHi,
      trigger: conditional ? trigger : "none: the entry zone is at the current price",
      stop_loss: sPub, targets: published,
      invalidation: `${side === "long" ? "a daily close below" : "a daily close above"} ${px(stop)}, or the setup expiring unfilled`,
      expires_at: iso(expires), expires_unix: expires,
    };
    decision = conditional ? (side === "long" ? "conditional_long" : "conditional_short") : side;
  }

  // ---- auditor, part 2: the setup itself ----
  if (setup && side) {
    const dir = side === "long" ? 1 : -1;
    void dir;
    const ok = levelsOrdered(side, setup.entry_low, setup.entry_high, setup.stop_loss, setup.targets.map((t) => t.price));
    findings.push({ check: "Level order", status: ok ? "pass" : "fail", detail: ok ? `stop, entry and targets are ordered for a ${side}` : "stop, entry and targets are not in the right order" });
    const best = Math.max(...setup.targets.map((t) => t.netRR), ...rejectedTargets.map((t) => t.netRR));
    const rrOk = !fallbackOnly; // every published target passed the exact per-target gate
    findings.push({
      check: "Net reward/risk", status: rrOk ? "pass" : "fail",
      detail: fallbackOnly
        ? rejectedTargets.length
          ? `no target clears ${minRR}R exactly; the best candidate pays ${best}R net of ${base.assumptions.roundTripCostPct}% costs`
          : `no level or measured move within the ${horizonDays}-day reach pays at least ${minRR}R`
        : `every published target clears ${minRR}R exactly; best ${best}R net of ${base.assumptions.roundTripCostPct}% costs (shown truncated)`,
    });
    const contradiction = (side === "long" && hT.trend === "down") || (side === "short" && hT.trend === "up");
    findings.push({ check: "Timeframe agreement", status: contradiction ? "warn" : "pass", detail: contradiction ? "hourly structure opposes the daily trend: confirmation is required" : `daily ${dT.trend}, hourly ${hT.trend}` });
    const vol = analysis.volume24hUsd;
    findings.push({ check: "Liquidity", status: vol === null ? "warn" : vol < 50_000 ? "fail" : vol < 250_000 ? "warn" : "pass", detail: vol === null ? "24h volume unavailable" : `24h volume $${vol.toLocaleString("en-US")}` });
    if (m.kind === "stock" && regime(now) !== "open") {
      findings.push({ check: "Session", status: "warn", detail: `US market is ${regime(now)}: the token trades but the shares do not, so the next open can gap through these levels` });
    }
    const wideBasis = perps.find((p) => Math.abs(p.basisPct) > 1);
    if (wideBasis) findings.push({ check: "Perp basis", status: "warn", detail: `${wideBasis.venue} perp is ${wideBasis.basisPct}% from the token price` });

    if (!ok || !rrOk || findings.some((f) => f.check === "Liquidity" && f.status === "fail")) {
      reasons.push(!rrOk ? (fallbackOnly ? `Rejected: no tested level or measured move is reachable within ${horizonDays} days at ${minRR}R or better.` : `Rejected: within the ${horizonDays}-day horizon the best reachable target pays ${best}R net, below the ${minRR}R minimum.`) : !ok ? "Rejected: the computed levels are inconsistent." : "Rejected: too little liquidity.");
      decision = "no_trade";
    }
  }
  if (decision === "no_trade" && !findings.some((f) => f.check === "Net reward/risk")) {
    findings.push({ check: "Edge", status: "pass", detail: "no setup qualified, so nothing is proposed" });
  }

  const verdict: Research["auditor"]["verdict"] =
    decision === "no_trade" ? (setup ? "rejected" : "approved") : decision.startsWith("conditional") || findings.some((f) => f.status === "warn") ? "conditional" : "approved";

  const finalSetup = decision === "no_trade" ? null : setup;
  const auditor = { verdict, findings };
  const elig = eligibilityOf({ decision, auditor, setup: finalSetup });
  return {
    ...base,
    setup_id: idFor(m.symbol, now, decision),
    decision,
    setup: finalSetup,
    analysis, reasons,
    rejected_targets: rejectedTargets,
    auditor,
    missing_data: missing,
    eligibility: elig.state,
    eligibility_reasons: elig.reasons,
    confirmation_required: elig.state === "wait",
  };
}

function idFor(symbol: string, now: number, decision: string) {
  return createHash("sha256").update(`${symbol}|${now}|${decision}`).digest("hex").slice(0, 16);
}

function sessionText(r: string) {
  return r === "open" ? "US market open" : r === "weekend" ? "US market closed for the weekend; token trades 24/7" : `US market ${r.replace("-", " ")}; token trades 24/7`;
}

function summarize(name: string, a: Research["analysis"]): string {
  const ch = a.change24hPct === null ? "" : ` ${a.change24hPct >= 0 ? "up" : "down"} ${Math.abs(a.change24hPct)}% in 24h,`;
  const tr = a.daily.trend === "range" ? "range-bound on the daily chart" : `in a daily ${a.daily.trend}trend`;
  return `${name} is${ch} ${tr} with daily RSI ${a.daily.rsi14} and a typical daily range of ${a.daily.atrPct}% (ATR14). Hourly structure: ${a.hourly.trend}.`;
}

function emptyAnalysis(price: number, ev: Evidence, now: number): Research["analysis"] {
  const z = { trend: "range" as Trend, close: price, ema20: Number.NaN, ema50: Number.NaN, rsi14: Number.NaN, atr14: Number.NaN };
  return {
    summary: "Not enough fresh data to analyze.", daily: { ...z, atrPct: Number.NaN }, hourly: z, supports: [], resistances: [],
    change24hPct: ev.quote.data.change24hPct, volume24hUsd: ev.quote.data.volume24hUsd,
    session: ev.market.kind === "crypto" ? "24/7 market" : sessionText(regime(now)), perps: [],
  };
}

/** Research older than this is not shown as current anywhere. */
export const RESEARCH_MAX_AGE_SECS = 1800;

export interface Blocker {
  state: Eligibility;
  reason: string;
}

/**
 * Eligibility at a moment in time, given an optional fresh price. Applied at
 * seal, in the APIs and on the desk, so a cached result can never look current.
 * Every independent blocker is returned, not only the first; the state is the
 * most severe (see below).
 *   stale or unverifiable research  -> unavailable
 *   expired thesis / price through stop -> skip
 *   price outside the entry band     -> wait
 * Severity: skip > unavailable > wait > ready.
 */
const pxText = (v: number) => (v >= 1000 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : v.toPrecision(4));

export function eligibilityAt(
  r: Pick<Research, "decision" | "auditor" | "setup" | "as_of_unix">,
  now: number,
  price?: { usd: number; time: number } | null,
  maxPriceAgeSecs = 600,
): { state: Eligibility; blockers: Blocker[] } {
  const base = eligibilityOf(r);
  const blockers: Blocker[] = base.state === "ready" ? [] : base.reasons.map((reason) => ({ state: base.state, reason }));
  const age = now - r.as_of_unix;
  if (age > RESEARCH_MAX_AGE_SECS) blockers.push({ state: "unavailable", reason: `Research is ${Math.round(age / 60)} min old (limit ${RESEARCH_MAX_AGE_SECS / 60} min); it must be refreshed before use.` });
  if (r.setup) {
    if (now >= r.setup.expires_unix) blockers.push({ state: "skip", reason: `The setup expired at ${r.setup.expires_at}.` });
    if (price === null || (price && now - price.time > maxPriceAgeSecs)) {
      blockers.push({ state: "unavailable", reason: price ? `The live price is ${now - price.time}s old (limit ${maxPriceAgeSecs}s).` : "No live price to check the entry band against." });
    } else if (price) {
      const dir = directionOf(r);
      const through = dir === "long" ? price.usd <= r.setup.stop_loss : dir === "short" ? price.usd >= r.setup.stop_loss : false;
      if (through) blockers.push({ state: "skip", reason: `Price ${pxText(price.usd)} is through the stop ${r.setup.stop_loss}; the thesis is invalidated.` });
      else if (price.usd < r.setup.entry_low || price.usd > r.setup.entry_high)
        blockers.push({ state: "wait", reason: `Price ${pxText(price.usd)} is outside the entry band ${r.setup.entry_low}–${r.setup.entry_high}.` });
    }
  }
  // An expired or invalidated thesis is final, so skip outranks a stale or missing input.
  const rank: Record<Eligibility, number> = { ready: 0, wait: 1, unavailable: 2, skip: 3 };
  const state = blockers.reduce<Eligibility>((acc, b) => (rank[b.state] > rank[acc] ? b.state : acc), "ready");
  return { state, blockers };
}
