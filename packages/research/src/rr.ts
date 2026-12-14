/**
 * Decimal-safe reward/risk and budget checks.
 *
 * Gates never compare rounded floats. Published prices are converted to integer
 * units of 1e-8 and every comparison is a cross-multiplication of integers, so
 * 1.4999R fails a 1.5R minimum and exactly 1.5R passes, every time.
 *
 * Net reward/risk for one target, per unit, at the entry midpoint E with a
 * round-trip cost c per unit:
 *     reward = dir * (T - E) - c
 *     risk   = dir * (E - S) + c
 * where dir is +1 for a long and -1 for a short.
 */

const SCALE = 100_000_000n; // 1e-8 price units

/** Converts a published decimal price to integer 1e-8 units, exactly for up to 8 decimals. */
export function units(x: number): bigint {
  if (!Number.isFinite(x)) throw new Error(`not a finite price: ${x}`);
  const neg = x < 0;
  const [int, frac = ""] = Math.abs(x).toFixed(8).split(".");
  const v = BigInt(int) * SCALE + BigInt((frac + "00000000").slice(0, 8));
  return neg ? -v : v;
}


export interface RRInput {
  side: "long" | "short";
  entryLow: number;
  entryHigh: number;
  stop: number;
  target: number;
  /** Round-trip cost in basis points of the entry midpoint (0.20% = 20). */
  costBps?: number;
  /** Round-trip cost per unit, in price terms. Use this or costBps. */
  costPerUnit?: number;
}

/** Numerator and denominator of net R, both scaled by the same positive factor. */
function parts(i: RRInput): { reward: bigint; risk: bigint } {
  const dir = i.side === "long" ? 1n : -1n;
  const eTwice = units(i.entryLow) + units(i.entryHigh); // 2E, exact
  const t2 = 2n * units(i.target);
  const s2 = 2n * units(i.stop);
  if (i.costPerUnit !== undefined) {
    const c2 = 2n * units(i.costPerUnit);
    return { reward: dir * (t2 - eTwice) - c2, risk: dir * (eTwice - s2) + c2 };
  }
  // Scale by 10_000 so the basis-point cost stays an integer: everything is 2 * 10_000 * true value.
  const bps = BigInt(Math.round((i.costBps ?? 0) * 100)); // hundredths of a bp, integer
  const k = 1_000_000n; // 10_000 bps * 100
  return { reward: k * dir * (t2 - eTwice) - bps * eTwice, risk: k * dir * (eTwice - s2) + bps * eTwice };
}

/** True when net R >= minRR exactly. minRR is given to at most 4 decimals. */
export function meetsMinRR(i: RRInput, minRR: number): boolean {
  const { reward, risk } = parts(i);
  if (risk <= 0n || reward <= 0n) return false;
  const m = BigInt(Math.round(minRR * 10_000));
  return reward * 10_000n >= risk * m;
}

/** Net R for display, truncated (never rounded up) to `dp` decimals. */
export function netRRDisplay(i: RRInput, dp = 2): number {
  const { reward, risk } = parts(i);
  if (risk <= 0n) return 0;
  const f = 10n ** BigInt(dp);
  const q = (reward * f) / risk; // BigInt division truncates toward zero
  return Number(q) / Number(f);
}

/**
 * True when a modeled loss fits within a budget, compared exactly at 1e-8 so a
 * fraction of a cent over the budget still fails (no rounding in the loss's favour).
 */
export function withinBudget(loss: number, budget: number): boolean {
  return units(loss) <= units(budget);
}

/** Every target strictly beyond the whole entry zone, stop strictly on the other side. */
export function levelsOrdered(side: "long" | "short", entryLow: number, entryHigh: number, stop: number, targets: number[]): boolean {
  const lo = units(entryLow), hi = units(entryHigh), s = units(stop);
  if (lo > hi || !targets.length) return false;
  if (side === "long") return s < lo && targets.every((t) => units(t) > hi);
  return s > hi && targets.every((t) => units(t) < lo);
}

export interface GateTarget {
  price: number;
  basis: string;
  netRR: number;
  label?: string;
}

/**
 * Labels targets T1..Tn in distance order, then gates each on its own. A failed
 * target keeps its original label and gets a reason; a later target is never
 * relabelled to stand in for it.
 */
export function gateTargets<T extends GateTarget>(
  side: "long" | "short", entryLow: number, entryHigh: number, stop: number, targets: T[], costBps: number, minRR: number,
): { passing: T[]; rejected: (T & { reason: string })[] } {
  const dir = side === "long" ? 1 : -1;
  const ordered = [...targets].sort((a, b) => dir * (a.price - b.price));
  const passing: T[] = [];
  const rejected: (T & { reason: string })[] = [];
  ordered.forEach((t, i) => {
    t.label = t.label ?? `T${i + 1}`;
    const inp = { side, entryLow, entryHigh, stop, target: t.price, costBps };
    t.netRR = netRRDisplay(inp);
    const reason = !levelsOrdered(side, entryLow, entryHigh, stop, [t.price])
      ? "not beyond the whole entry zone"
      : !meetsMinRR(inp, minRR)
        ? `${t.netRR}R net (exact) is below the ${minRR}R minimum`
        : "";
    if (reason) rejected.push({ ...t, reason });
    else passing.push(t);
  });
  return { passing, rejected };
}
