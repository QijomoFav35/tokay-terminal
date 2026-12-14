/**
 * US equity session clock in America/New_York, DST-aware via Intl.
 * Regular session: Monday to Friday, 9:30 to 16:00 ET. Exchange holidays are
 * not modelled; a holiday shows up as a flat or missing session in the data.
 */

export interface EtParts {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0 = Sunday .. 6 = Saturday
  hour: number;
  minute: number;
}

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric", month: "numeric", day: "numeric",
  hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23",
});
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function etParts(unixSecs: number): EtParts {
  const parts = Object.fromEntries(fmt.formatToParts(new Date(unixSecs * 1000)).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    weekday: WD[parts.weekday], hour: Number(parts.hour), minute: Number(parts.minute),
  };
}

/** Minutes since ET midnight. */
export function etMinutes(t: number): number {
  const p = etParts(t);
  return p.hour * 60 + p.minute;
}

/** ET calendar day key, e.g. "2026-12-11". */
export function etDayKey(t: number): string {
  const p = etParts(t);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export const OPEN_MIN = 9 * 60 + 30;
export const CLOSE_MIN = 16 * 60;

export function isWeekday(t: number): boolean {
  const w = etParts(t).weekday;
  return w >= 1 && w <= 5;
}

export function inRegularSession(t: number): boolean {
  if (!isWeekday(t)) return false;
  const m = etMinutes(t);
  return m >= OPEN_MIN && m < CLOSE_MIN;
}

export type Regime = "open" | "pre-market" | "after-hours" | "overnight" | "weekend";

/** Market regime at time t (ET). Weekend runs Friday 16:00 to Monday 4:00. */
export function regime(t: number): Regime {
  const p = etParts(t);
  const m = p.hour * 60 + p.minute;
  if (p.weekday === 6 || p.weekday === 0) return "weekend";
  if (p.weekday === 5 && m >= CLOSE_MIN) return "weekend";
  if (p.weekday === 1 && m < 4 * 60) return "weekend";
  if (m >= OPEN_MIN && m < CLOSE_MIN) return "open";
  if (m >= 4 * 60 && m < OPEN_MIN) return "pre-market";
  if (m >= CLOSE_MIN && m < 20 * 60) return "after-hours";
  return "overnight";
}
