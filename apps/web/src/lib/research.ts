/** Research access for pages and the API: cached per market, refreshed when older than maxAge. */
import { eligibilityAt, MARKETS, type Research } from "@tokay/research";
import { runtime } from "./arena";

export async function getResearch(symbol: string, maxAgeSecs = 600): Promise<Research> {
  const rt = runtime();
  if (!rt) throw new Error("Research is not configured on this server");
  const m = MARKETS.find((x) => x.symbol.toLowerCase() === symbol.toLowerCase());
  if (!m) throw new Error(`Unknown market ${symbol}`);
  const hit = rt.desk.latest.get(m.symbol);
  if (hit && Date.now() / 1000 - hit.as_of_unix <= maxAgeSecs) return hit;
  return rt.desk.research(m.symbol);
}

/** Latest results for every market; researches the missing ones (4 at a time). */
export async function getAllResearch(maxAgeSecs = 1800): Promise<Research[]> {
  const out: Research[] = [];
  for (let i = 0; i < MARKETS.length; i += 4) {
    const batch = await Promise.all(MARKETS.slice(i, i + 4).map((m) => getResearch(m.symbol, maxAgeSecs).catch(() => null)));
    out.push(...(batch.filter(Boolean) as Research[]));
  }
  return out;
}

export const DECISION_LABEL: Record<string, string> = {
  long: "Long", short: "Short", conditional_long: "Long, if confirmed", conditional_short: "Short, if confirmed",
  no_trade: "No trade", unavailable: "Unavailable",
};

/**
 * The one state every page and API shows for a research result right now:
 * shared eligibility re-checked for age and expiry (no live price here; the desk
 * adds the price band check with a fresh quote).
 */
export function stateNow(r: Research, now = Math.floor(Date.now() / 1000)) {
  return eligibilityAt(r, now);
}
