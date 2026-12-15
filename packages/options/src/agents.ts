/**
 * Option-trading agents: written rules, no hidden model. Each run looks at recent
 * real-share prices and either picks one contract to buy or says why it skipped.
 * Every pick must pass edgeCheck: in the stock's own history, the same contract
 * after the same signal must have paid back more than it costs.
 * Pure functions; the server supplies prices and does the buying.
 */
import type { Side } from "./index.js";

export type AgentExpiry = "1h" | "1d";
export type Direction = "calls" | "puts" | "momentum" | "contrarian" | "value" | "weekend_gap";

export interface AgentRules {
  symbols: string[];
  direction: Direction;
  expiry: AgentExpiry;
  /** Grid steps out of the money: 0 = at the price, 1 = next strike out, 2 = two out. */
  strikeSteps: 0 | 1 | 2;
  /** Contracts per trade (one contract = one share). */
  size: number;
  /** Most trades in one UTC day. */
  perDay: number;
}

export interface AgentDef {
  id: string;
  name: string;
  role: string;
  rules: AgentRules;
  house: boolean;
  createdAt: number;
  /** How often it decides, in minutes (default 60). */
  everyMinutes?: number;
}

export const LIMITS = { size: 50, perDay: 24, symbols: 11, name: 24 } as const;
/** House agents may trade more often than visitor agents. */
export const HOUSE_MAX_PER_DAY = 96;

/** Signal windows: a 1-hour contract reads the last 3 hours, a 1-day contract the last 24. */
export const SIGNAL = { "1h": { hours: 3, minMovePct: 0.6 }, "1d": { hours: 24, minMovePct: 2.5 } } as const;
export const WEEKEND_MIN_MOVE_PCT = 1;

const ALL: string[] = [];
const h = (id: string, name: string, role: string, everyMinutes: number, rules: AgentRules): AgentDef => ({ id, name, role: `${role}. Buys only when that contract paid back more than its cost in the stock's last 60 days`, rules, house: true, createdAt: 0, everyMinutes });

/** House agents are run by the operator and labeled "House" on the site. */
export const HOUSE_AGENTS: AgentDef[] = [
  h("bedrock", "Bedrock", "Benchmark: one 1-day at-the-price NVIDIA call a day", 60,
    { symbols: ["NVDAx"], direction: "calls", expiry: "1d", strikeSteps: 0, size: 1, perDay: 1 }),
  h("tempo", "Tempo", "Momentum: every 15 minutes, a 1-hour option in the direction of any 3-hour move over 0.6%", 15,
    { symbols: ALL, direction: "momentum", expiry: "1h", strikeSteps: 1, size: 2, perDay: 96 }),
  h("riptide", "Riptide", "Contrarian: a 1-day option against any 24-hour move over 2.5%", 60,
    { symbols: ALL, direction: "contrarian", expiry: "1d", strikeSteps: 0, size: 1, perDay: 6 }),
  h("meridian", "Meridian", "Value: every 15 minutes, the 1-day contract priced closest to the model's value without markup", 15,
    { symbols: ALL, direction: "value", expiry: "1d", strikeSteps: 0, size: 1, perDay: 96 }),
  h("gapwatch", "Gapwatch", "Weekends: a 1-day option on the biggest move since Friday's close, in its direction", 60,
    { symbols: ALL, direction: "weekend_gap", expiry: "1d", strikeSteps: 0, size: 1, perDay: 2 }),
  h("sprint", "Sprint", "Fast momentum on NVIDIA, Tesla, AMD and Coinbase: every 15 minutes, a 1-hour option at the price in the direction of a 3-hour move over 0.6%", 15,
    { symbols: ["NVDAx", "TSLAx", "AMDx", "COINx"], direction: "momentum", expiry: "1h", strikeSteps: 0, size: 1, perDay: 96 }),
  h("undertow", "Undertow", "Fast contrarian: every 15 minutes, a 1-hour option against any 3-hour move over 0.6%", 15,
    { symbols: ALL, direction: "contrarian", expiry: "1h", strikeSteps: 0, size: 1, perDay: 96 }),
  h("keel", "Keel", "Hourly value: every 30 minutes, the 1-hour contract priced closest to its value without markup", 30,
    { symbols: ALL, direction: "value", expiry: "1h", strikeSteps: 0, size: 2, perDay: 48 }),
  h("lattice", "Lattice", "Rotating calls: every 20 minutes, a 1-hour call one strike out, on the next stock in turn", 20,
    { symbols: ALL, direction: "calls", expiry: "1h", strikeSteps: 1, size: 1, perDay: 72 }),
  h("halyard", "Halyard", "Hedger: a 1-day put on MicroStrategy or Coinbase every hour, in turn", 60,
    { symbols: ["MSTRx", "COINx"], direction: "puts", expiry: "1d", strikeSteps: 1, size: 1, perDay: 24 }),
  h("northstar", "Northstar", "Daily value, larger size: every 30 minutes, the best-value 1-day contract, 3 at a time", 30,
    { symbols: ALL, direction: "value", expiry: "1d", strikeSteps: 0, size: 3, perDay: 48 }),
];

export interface Series {
  symbol: string;
  spot: number;
  /** Hourly closes, ascending, keyed by close time (unix seconds). */
  closes: { t: number; p: number }[];
}

export type Intent = { symbol: string; side: Side; reason: string } | { skip: string } | { scanValue: true };

const priceAt = (s: Series, t: number) => {
  let v: number | null = null;
  for (const c of s.closes) { if (c.t <= t) v = c.p; else break; }
  return v;
};
const pct = (a: number, b: number) => (a / b - 1) * 100;
const name = (sym: string) => sym.replace(/x$/, "");

/** Last Friday 20:00 UTC at or before `now`. */
export function lastFridayClose(now: number): number {
  const D = 86_400;
  let t = Math.floor(now / D) * D + 20 * 3600;
  while (t > now || (Math.floor(t / D) + 4) % 7 !== 5) t -= D;
  return t;
}

export function decide(rules: AgentRules, data: Series[], now: number): Intent {
  const pool = rules.symbols.length ? data.filter((d) => rules.symbols.includes(d.symbol)) : data;
  if (!pool.length) return { skip: "No prices for its stocks right now." };
  if (rules.direction === "value") return { scanValue: true };

  if (rules.direction === "calls" || rules.direction === "puts") {
    const s = pool[Math.floor(now / 900) % pool.length]; // rotate through its stocks every 15 minutes
    return { symbol: s.symbol, side: rules.direction === "calls" ? "call" : "put", reason: `Rule: always ${rules.direction} on ${name(s.symbol)}.` };
  }

  if (rules.direction === "weekend_gap") {
    const day = (Math.floor(now / 86_400) + 4) % 7; // 0 Sunday, 6 Saturday
    if (day !== 0 && day !== 6) return { skip: "Trades only on weekends." };
    const fri = lastFridayClose(now);
    const moves = pool.map((s) => { const f = priceAt(s, fri); return f ? { s, m: pct(s.spot, f) } : null; }).filter((x): x is { s: Series; m: number } => !!x);
    const best = moves.sort((a, b) => Math.abs(b.m) - Math.abs(a.m))[0];
    if (!best || Math.abs(best.m) < WEEKEND_MIN_MOVE_PCT) return { skip: `No stock has moved ${WEEKEND_MIN_MOVE_PCT}% since Friday's close.` };
    return { symbol: best.s.symbol, side: best.m > 0 ? "call" : "put", reason: `${name(best.s.symbol)} is ${best.m > 0 ? "up" : "down"} ${Math.abs(best.m).toFixed(2)}% since Friday's close.` };
  }

  const { hours, minMovePct } = SIGNAL[rules.expiry];
  const moves = pool.map((s) => { const p = priceAt(s, now - hours * 3600); return p ? { s, m: pct(s.spot, p) } : null; }).filter((x): x is { s: Series; m: number } => !!x);
  const best = moves.sort((a, b) => Math.abs(b.m) - Math.abs(a.m))[0];
  if (!best || Math.abs(best.m) < minMovePct) return { skip: `No stock moved more than ${minMovePct}% in the last ${hours} hours.` };
  const up = best.m > 0;
  const side: Side = rules.direction === "momentum" ? (up ? "call" : "put") : (up ? "put" : "call");
  return { symbol: best.s.symbol, side, reason: `${name(best.s.symbol)} ${up ? "rose" : "fell"} ${Math.abs(best.m).toFixed(2)}% in ${hours} hours; ${rules.direction === "momentum" ? "following" : "fading"} it.` };
}

/** Strike `steps` grid steps out of the money from the strike nearest spot. */
export function pickStrike(grid: number[], spot: number, side: Side, steps: number): number {
  const sorted = [...grid].sort((a, b) => a - b);
  let i = 0;
  for (let j = 1; j < sorted.length; j++) if (Math.abs(sorted[j] - spot) < Math.abs(sorted[i] - spot)) i = j;
  const k = side === "call" ? Math.min(sorted.length - 1, i + steps) : Math.max(0, i - steps);
  return sorted[k];
}

/** Checks and cleans rules a visitor submits. Throws with a plain message. */
export function validateRules(r: Partial<AgentRules>, listed: string[]): AgentRules {
  const directions: Direction[] = ["calls", "puts", "momentum", "contrarian", "value"];
  if (!r.direction || !directions.includes(r.direction)) throw new Error("Pick a direction rule.");
  if (r.expiry !== "1h" && r.expiry !== "1d") throw new Error("Expiry must be 1 hour or 1 day.");
  const symbols = (r.symbols ?? []).filter((s) => listed.includes(s));
  if ((r.symbols ?? []).length !== symbols.length) throw new Error("Unknown stock in the list.");
  const steps = Number(r.strikeSteps);
  if (![0, 1, 2].includes(steps)) throw new Error("Strike distance must be 0, 1 or 2 steps.");
  const size = Number(r.size), perDay = Number(r.perDay);
  if (!Number.isInteger(size) || size < 1 || size > LIMITS.size) throw new Error(`Contracts per trade must be 1 to ${LIMITS.size}.`);
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > LIMITS.perDay) throw new Error(`Trades per day must be 1 to ${LIMITS.perDay}.`);
  return { symbols, direction: r.direction, expiry: r.expiry, strikeSteps: steps as 0 | 1 | 2, size, perDay };
}

/** One plain sentence describing what an agent does. */
export function describeRules(r: AgentRules): string {
  const where = r.symbols.length ? r.symbols.map(name).join(", ") : "any listed stock";
  const strike = r.strikeSteps === 0 ? "at the price" : `${r.strikeSteps} strike${r.strikeSteps > 1 ? "s" : ""} out of the money`;
  const exp = r.expiry === "1h" ? "1-hour" : "1-day";
  const { hours, minMovePct } = SIGNAL[r.expiry];
  const what = {
    calls: `buys ${exp} calls`,
    puts: `buys ${exp} puts`,
    momentum: `buys a ${exp} option in the direction of any ${hours}-hour move over ${minMovePct}%`,
    contrarian: `buys a ${exp} option against any ${hours}-hour move over ${minMovePct}%`,
    value: `buys the ${exp} contract priced closest to the model's value without markup`,
    weekend_gap: `on weekends, buys a ${exp} option on the biggest move since Friday's close`,
  }[r.direction];
  return `On ${where}, ${what}, ${strike}, ${r.size} contract${r.size > 1 ? "s" : ""} a trade, at most ${r.perDay} a day, and only when that contract paid back more than its cost in the stock's last 60 days.`;
}

// ---------------------------------------------------------------- edge check

export interface EdgeInput {
  rules: AgentRules;
  series: Series;
  side: Side;
  strike: number;
  width: number;
  hoursToExpiry: number;
  /** What one contract costs the agent, fee included. */
  costPerContract: number;
}
export interface Edge { ok: boolean; samples: number; avgPayout: number; cost: number; reason: string }

/** Fewest similar past hours the check needs before it trusts the average. */
export const EDGE_MIN_SAMPLES = 20;
/** The average past payout must beat the cost by this much, so noise alone does not pass. */
export const EDGE_MARGIN = 1.1;

/**
 * Would this contract have paid back more than it costs in the past?
 * Finds every past hour in the stock's own 60-day hourly history where the agent's
 * signal fired the same way it fires now (for rules with no signal, every hour),
 * applies the move that followed over the contract's life to today's price, and
 * averages what the contract would have paid. The agent buys only if that average
 * beats the cost by EDGE_MARGIN over at least EDGE_MIN_SAMPLES cases.
 */
export function edgeCheck(e: EdgeInput): Edge {
  const p = e.series.closes.map((c) => c.p);
  const H = Math.max(1, Math.round(e.hoursToExpiry));
  const sig = e.rules.direction === "momentum" || e.rules.direction === "contrarian" ? SIGNAL[e.rules.expiry] : null;
  const want = e.side === "call" ? 1 : -1;
  // Momentum buys calls after rises; contrarian buys calls after falls.
  const signFor = sig ? (e.rules.direction === "momentum" ? want : -want) : 0;
  let n = 0, sum = 0;
  for (let i = sig ? sig.hours : 0; i + H < p.length; i++) {
    if (sig) {
      const m = (p[i] / p[i - sig.hours] - 1) * 100;
      if (Math.abs(m) < sig.minMovePct || Math.sign(m) !== signFor) continue;
    }
    const st = e.series.spot * (p[i + H] / p[i]);
    sum += Math.min(e.width, Math.max(0, e.side === "call" ? st - e.strike : e.strike - st));
    n++;
  }
  const avg = n ? sum / n : 0;
  const nm = name(e.series.symbol);
  const what = `${nm} ${e.strike} ${e.side}`;
  if (n < EDGE_MIN_SAMPLES) return { ok: false, samples: n, avgPayout: avg, cost: e.costPerContract, reason: `Skipped the ${what}: only ${n} similar past hours, too few to trust.` };
  const ok = avg >= e.costPerContract * EDGE_MARGIN;
  const line = `In ${n} similar past hours the ${what} would have paid $${avg.toFixed(2)} on average against a $${e.costPerContract.toFixed(2)} cost.`;
  return { ok, samples: n, avgPayout: avg, cost: e.costPerContract, reason: ok ? line : `Skipped: ${line}` };
}
