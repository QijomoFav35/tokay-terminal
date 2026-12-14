/**
 * Trading setups. Each setup answers one question: at decision time t, given
 * only prices at or before t, is there a call, and with what direction and
 * horizon? The backtest and the live agents call the same function, so a
 * backtest always measures exactly the rule the agent trades.
 */
import { etParts, etMinutes, isWeekday } from "./time.js";

export interface Point {
  t: number; // unix seconds
  p: number; // USD
}

export interface Signal {
  direction: 0 | 1; // 0 long, 1 short (matches the arena program)
  horizon: number; // unix seconds; the call settles at the first price at or after this
  /** human-readable inputs behind the signal */
  basis: Record<string, number | string>;
}

export interface Setup {
  id: string;
  kind: "weekend" | "weekday";
  description: string;
  params: Record<string, number>;
  /** Times the backtest asks the setup to decide (hourly points matching its schedule). */
  isDecisionTime(t: number): boolean;
  evaluate(points: Point[], t: number): Signal | null;
}

const HOUR = 3600;

/** Last point at or before t (points sorted by t). */
export function lastAtOrBefore(points: Point[], t: number): Point | undefined {
  let lo = 0, hi = points.length - 1, ans: Point | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= t) { ans = points[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** First point at or after t, within maxLagSecs. */
export function firstAtOrAfter(points: Point[], t: number, maxLagSecs = HOUR): Point | undefined {
  let lo = 0, hi = points.length - 1, ans: Point | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t >= t) { ans = points[mid]; hi = mid - 1; } else lo = mid + 1;
  }
  return ans && ans.t - t <= maxLagSecs ? ans : undefined;
}

/** Unix time of the given ET wall-clock minute on the same ET date as t. */
function sameEtDayAt(t: number, minuteOfDay: number): number {
  return t - etMinutes(t) * 60 - (t % 60) + minuteOfDay * 60;
}

/** A fresh price: last point at or before t, no older than maxAgeSecs. */
function fresh(points: Point[], t: number, maxAgeSecs: number): Point | undefined {
  const p = lastAtOrBefore(points, t);
  return p && t - p.t <= maxAgeSecs ? p : undefined;
}

// ---------- weekend ----------

/** Sunday 18:00 ET to Monday 08:00 ET. Backtest decides Sunday 20:00 ET. */
function inWeekendDecisionWindow(t: number): boolean {
  const p = etParts(t);
  const m = p.hour * 60 + p.minute;
  return (p.weekday === 0 && m >= 18 * 60) || (p.weekday === 1 && m < 8 * 60);
}

/** Friday 16:00 ET before the weekend containing t. */
function fridayCloseBefore(t: number): number {
  const p = etParts(t);
  const daysBack = p.weekday === 0 ? 2 : 3; // Sunday -> Friday, Monday -> Friday
  return sameEtDayAt(t - daysBack * 86_400, 16 * 60);
}

/** Monday 10:00 ET after the weekend containing t: the first hourly point after the 9:30 open. */
function mondayOpenAfter(t: number): number {
  const p = etParts(t);
  const daysAhead = p.weekday === 0 ? 1 : 0;
  return sameEtDayAt(t + daysAhead * 86_400, 10 * 60);
}

function weekendMove(points: Point[], t: number) {
  if (!inWeekendDecisionWindow(t)) return null;
  const fri = lastAtOrBefore(points, fridayCloseBefore(t));
  const now = fresh(points, t, 2 * HOUR);
  if (!fri || !now || fridayCloseBefore(t) - fri.t > 2 * HOUR) return null;
  return { fri, now, move: now.p / fri.p - 1 };
}

export function weekendFollow(threshold = 0.005): Setup {
  return {
    id: "weekend_follow",
    kind: "weekend",
    description: "If the token moved more than the threshold between Friday's close and Sunday night, call the same direction for Monday's open.",
    params: { threshold },
    isDecisionTime: (t) => { const p = etParts(t); return p.weekday === 0 && p.hour === 20 && p.minute === 0; },
    evaluate(points, t) {
      const w = weekendMove(points, t);
      if (!w || Math.abs(w.move) < threshold) return null;
      return {
        direction: w.move > 0 ? 0 : 1,
        horizon: mondayOpenAfter(t),
        basis: { fridayClose: w.fri.p, weekendPrice: w.now.p, weekendMovePct: +(w.move * 100).toFixed(3) },
      };
    },
  };
}

export function weekendFade(threshold = 0.005): Setup {
  const f = weekendFollow(threshold);
  return {
    ...f,
    id: "weekend_fade",
    description: "If the token moved more than the threshold between Friday's close and Sunday night, call the opposite direction for Monday's open.",
    evaluate(points, t) {
      const s = f.evaluate(points, t);
      return s ? { ...s, direction: s.direction === 0 ? 1 : 0 } : null;
    },
  };
}

export function alwaysUpWeekend(): Setup {
  return {
    id: "always_up_weekend",
    kind: "weekend",
    description: "No-skill baseline: always call up from Sunday night to Monday's open.",
    params: {},
    isDecisionTime: (t) => { const p = etParts(t); return p.weekday === 0 && p.hour === 20 && p.minute === 0; },
    evaluate(points, t) {
      if (!inWeekendDecisionWindow(t) || !fresh(points, t, 2 * HOUR)) return null;
      return { direction: 0, horizon: mondayOpenAfter(t), basis: { rule: "always up" } };
    },
  };
}

// ---------- weekday ----------

const at = (t: number, h: number, m = 0) => etMinutes(t) === h * 60 + m;

export function firstHourBreakout(threshold = 0.003): Setup {
  return {
    id: "first_hour_breakout",
    kind: "weekday",
    description: "At 11:00 ET, if price moved more than the threshold since 10:00 ET, call that direction for one hour.",
    params: { threshold },
    isDecisionTime: (t) => isWeekday(t) && at(t, 11),
    evaluate(points, t) {
      if (!isWeekday(t)) return null;
      const m = etMinutes(t);
      if (m < 11 * 60 || m > 11 * 60 + 30) return null; // live window 11:00-11:30 ET
      const ref = lastAtOrBefore(points, sameEtDayAt(t, 10 * 60));
      const now = fresh(points, t, HOUR);
      if (!ref || !now || sameEtDayAt(t, 10 * 60) - ref.t > HOUR) return null;
      const move = now.p / ref.p - 1;
      if (Math.abs(move) < threshold) return null;
      return {
        direction: move > 0 ? 0 : 1,
        horizon: t + HOUR,
        basis: { price1000: ref.p, priceNow: now.p, movePct: +(move * 100).toFixed(3) },
      };
    },
  };
}

export function meanReversion1h(threshold = 0.008): Setup {
  return {
    id: "mean_reversion_1h",
    kind: "weekday",
    description: "Between 11:00 and 15:00 ET, if price moved more than the threshold in the last hour, call the opposite direction for one hour.",
    params: { threshold },
    isDecisionTime: (t) => isWeekday(t) && etMinutes(t) % 60 === 0 && etMinutes(t) >= 11 * 60 && etMinutes(t) <= 15 * 60,
    evaluate(points, t) {
      if (!isWeekday(t)) return null;
      const m = etMinutes(t);
      if (m < 11 * 60 || m > 15 * 60) return null;
      const now = fresh(points, t, HOUR);
      const prev = now && lastAtOrBefore(points, now.t - HOUR);
      if (!now || !prev || now.t - prev.t > HOUR + 600) return null;
      const move = now.p / prev.p - 1;
      if (Math.abs(move) < threshold) return null;
      return {
        direction: move > 0 ? 1 : 0,
        horizon: t + HOUR,
        basis: { priceHourAgo: prev.p, priceNow: now.p, movePct: +(move * 100).toFixed(3) },
      };
    },
  };
}

export function alwaysUpDay(): Setup {
  return {
    id: "always_up_day",
    kind: "weekday",
    description: "No-skill baseline: at 11:00 ET, always call up for one hour.",
    params: {},
    isDecisionTime: (t) => isWeekday(t) && at(t, 11),
    evaluate(points, t) {
      if (!isWeekday(t)) return null;
      const m = etMinutes(t);
      if (m < 11 * 60 || m > 11 * 60 + 30 || !fresh(points, t, HOUR)) return null;
      return { direction: 0, horizon: t + HOUR, basis: { rule: "always up" } };
    },
  };
}

export const SETUPS: Record<string, () => Setup> = {
  weekend_follow: () => weekendFollow(),
  weekend_fade: () => weekendFade(),
  always_up_weekend: () => alwaysUpWeekend(),
  first_hour_breakout: () => firstHourBreakout(),
  mean_reversion_1h: () => meanReversion1h(),
  always_up_day: () => alwaysUpDay(),
};
