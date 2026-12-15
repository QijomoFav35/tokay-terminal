/** US stock market session, for the gap risk on tokenized stocks outside market hours. */
import { inRegularSession, regime } from "@tokay/backtest";

/** Session now, and the next regular open (weekdays 9:30 ET; exchange holidays are not included). */
export function usSession(now: number) {
  const state = regime(now);
  let next: number | null = null;
  if (state !== "open") for (let t = now - (now % 300) + 300; t < now + 5 * 86_400; t += 300) if (inRegularSession(t)) { next = t; break; }
  return { state, next };
}
