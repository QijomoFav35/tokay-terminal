/** Pure rules behind the insight cards, kept apart from data fetching so they can be tested. */

export function leanOf(i: { whales: { buys: number; sells: number; buyUsd: number; sellUsd: number }; flow: { buys24h: number; sells24h: number } }): { lean: "call" | "put" | null; why: string } {
  const w = i.whales, wTot = w.buyUsd + w.sellUsd;
  const wNet = wTot ? (w.buyUsd - w.sellUsd) / wTot : 0;
  const tx = i.flow.buys24h + i.flow.sells24h;
  const tNet = tx ? (i.flow.buys24h - i.flow.sells24h) / tx : 0;
  if (w.buys + w.sells >= 2 && Math.abs(wNet) >= 0.3) return { lean: wNet > 0 ? "call" : "put", why: `Whale ${wNet > 0 ? "buying" : "selling"} was ${Math.round(Math.abs(wNet) * 100)}% one-sided in the last 24 hours.` };
  if (tx >= 100 && Math.abs(tNet) >= 0.15) return { lean: tNet > 0 ? "call" : "put", why: `${Math.round(((tNet > 0 ? i.flow.buys24h : i.flow.sells24h) / tx) * 100)}% of the last 24 hours' trades were ${tNet > 0 ? "buys" : "sells"}.` };
  return { lean: null, why: "Flow was close to even in the last 24 hours." };
}


export const BANNED = /\b(will|guarantee|definitely|surge|skyrocket|moon|plummet|crash|should buy|should sell|recommend|pressure|upward|downward|bullish|bearish|likely|expect|upside|downside|rally|drop|rise|fall)/i;

/** Every number in a note must match a number in that stock's facts (to rounding, or in thousands). */
export function numbersCheck(text: string, facts: Record<string, unknown>): boolean {
  const known = Object.values(facts).filter((v): v is number => typeof v === "number");
  const found = [...text.matchAll(/\$?(\d[\d,]*\.?\d*)\s*(k|K|M)?/g)].map((m) => Number(m[1].replace(/,/g, "")) * (m[2] === "M" ? 1e6 : m[2] ? 1e3 : 1));
  return found.every((n) => n === 0 || known.some((k) => Math.abs(k) > 0 && Math.abs(n - Math.abs(k)) / Math.abs(k) <= 0.02 || Math.abs(n - Math.abs(k)) < 0.011));
}


/** Tidies a written note: no em dashes, no minus sign before "below/above/discount/premium", thousands separators. */
export function cleanNote(t: string): string {
  return t.replace(/\s+—\s+/g, ", ").replace(/-(\d[\d.]*%) (below|above|discount|premium)/g, "$1 $2").replace(/(?<![\d.,])\d{4,}(?![\d.,]*\d)/g, (m) => Number(m).toLocaleString("en-US")).trim();
}

/** A note is shown only if it is short, uses no forecasting words or field names, and quotes only the card's numbers. */
export function noteOk(text: string, facts: Record<string, unknown>): boolean {
  return !!text && text.length < 400 && !BANNED.test(text) && !/[a-z][A-Z]|null|undefined/.test(text) && numbersCheck(text, facts);
}
