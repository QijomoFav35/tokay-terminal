/**
 * Fair value, the way market makers price an ETF against its basket: what the
 * asset is worth right now, from the instruments that track it.
 *
 * For a tokenized stock the closest live measure is its perpetual futures,
 * which trade around the clock at the market's price for the share. CoinGecko
 * /derivatives lists them per venue; fair value is the median of their prices.
 * Buying the token well above that price overpays for the same exposure.
 */
export interface FairValue {
  usd: number;
  venues: string[];
}

export const MAX_PREMIUM_PCT = 0.5;

/** Median of the perp prices; null without any. Pure. */
export function fairValueFrom(perps: { venue: string; usd: number }[]): FairValue | null {
  const ok = perps.filter((p) => Number.isFinite(p.usd) && p.usd > 0);
  if (!ok.length) return null;
  const s = ok.map((p) => p.usd).sort((a, b) => a - b);
  const mid = s.length >> 1;
  return { usd: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2, venues: ok.map((p) => p.venue) };
}

/** Percent the price is above (+) or below (-) fair value. */
export const premiumPct = (price: number, fair: FairValue) => (price / fair.usd - 1) * 100;
