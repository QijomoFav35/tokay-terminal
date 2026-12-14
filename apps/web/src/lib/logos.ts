/**
 * Token icons as published by CoinGecko for each market (the xStock's or the
 * coin's own image), fetched in one call and cached for a day. Display only:
 * a missing icon falls back to the ticker monogram and never blocks a page.
 */
import { MARKETS } from "@tokay/research";

let cache: { at: number; logos: Record<string, string> } | null = null;
const DAY = 86_400_000;

export async function marketLogos(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < DAY) return cache.logos;
  try {
    const ids = MARKETS.map((m) => m.coingeckoId).join(",");
    const r = await fetch(`https://pro-api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${ids}&per_page=50`, {
      headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
    const list = (await r.json()) as { id: string; image?: string }[];
    const byId = new Map(list.map((c) => [c.id, c.image]));
    const logos: Record<string, string> = {};
    for (const m of MARKETS) {
      const url = byId.get(m.coingeckoId);
      // Only CoinGecko's own image host; the small size is plenty for a 30px icon.
      if (url && url.startsWith("https://coin-images.coingecko.com/")) logos[m.symbol] = url.replace("/large/", "/small/");
    }
    cache = { at: Date.now(), logos };
    return logos;
  } catch {
    return cache?.logos ?? {};
  }
}
