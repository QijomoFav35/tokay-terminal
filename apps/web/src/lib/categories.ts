/**
 * Markets grouped by asset class for the category pages. Each class has its own
 * color (see --stocks, --crypto, --commod, --stable in globals.css).
 */
import { MARKETS, eligibilityAt, type Research } from "@tokay/research";
import { inRegularSession, regime } from "@tokay/backtest";
import { CG, cached } from "./desk";

export type Category = "stocks" | "indices" | "commodities" | "crypto";

export const CATEGORY: Record<string, Category> = Object.fromEntries(
  MARKETS.map((m) => [m.symbol, m.kind === "crypto" ? "crypto" : m.symbol === "GLDx" ? "commodities" : m.symbol === "SPYx" || m.symbol === "QQQx" ? "indices" : "stocks"]),
);

export const CLASS_COLOR: Record<Category, string> = { stocks: "var(--stocks)", indices: "var(--stocks)", commodities: "var(--commod)", crypto: "var(--crypto)" };
export const CLASS_LABEL: Record<Category, string> = { stocks: "Stock", indices: "Index fund", commodities: "Commodity", crypto: "Crypto" };

export interface CardRow {
  symbol: string;
  name: string;
  category: Category;
  logo: string | null;
  price: number | null;
  change: number | null;
  status: "ready" | "wait" | "skip" | "unavailable";
  side: "long" | "short" | null;
  note: string;
}

/** Plain words for the research state, for people new to trading. */
export const STATUS_TEXT: Record<CardRow["status"], string> = { ready: "Setup ready", wait: "Waiting for entry", skip: "No trade now", unavailable: "No data now" };

export function cardRows(research: Research[], logos: Record<string, string>, now: number, only?: Category[]): CardRow[] {
  return MARKETS.filter((m) => !only || only.includes(CATEGORY[m.symbol])).map((m) => {
    const r = research.find((x) => x.symbol === m.symbol);
    const e = r ? eligibilityAt(r, now) : null;
    const side = r?.decision.includes("long") ? "long" : r?.decision.includes("short") ? "short" : null;
    return {
      symbol: m.symbol, name: m.name, category: CATEGORY[m.symbol], logo: logos[m.symbol] ?? null,
      price: r?.reference_price ?? null, change: r?.analysis.change24hPct ?? null,
      status: (e?.state ?? "unavailable") as CardRow["status"], side,
      note: r?.analysis.summary ?? "",
    };
  });
}

export interface CgCoin { id: string; symbol: string; name: string; image: string | null; price: number | null; change24h: number | null; marketCap: number | null; volume24h: number | null }

async function coinsMarkets(query: string): Promise<CgCoin[]> {
  const r = await fetch(`${CG}/coins/markets?vs_currency=usd&${query}`, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
  const list = (await r.json()) as Record<string, unknown>[];
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return list.map((c) => ({
    id: String(c.id), symbol: String(c.symbol).toUpperCase(), name: String(c.name),
    image: typeof c.image === "string" && c.image.startsWith("https://coin-images.coingecko.com/") ? c.image.replace("/large/", "/small/") : null,
    price: n(c.current_price), change24h: n(c.price_change_percentage_24h), marketCap: n(c.market_cap), volume24h: n(c.total_volume),
  }));
}

/** The largest stablecoins by market cap, from CoinGecko's stablecoins category. Cached five minutes. */
export const stablecoins = () => cached("stablecoins", 300, () => coinsMarkets("category=stablecoins&order=market_cap_desc&per_page=10&page=1"));
/** Tokenized gold on CoinGecko (PAX Gold, Tether Gold). Cached five minutes. */
export const tokenizedGold = () => cached("gold", 300, () => coinsMarkets("ids=pax-gold,tether-gold"));

/** US stock market session now, and the next regular open (weekdays 9:30 ET; exchange holidays are not included). */
export function usSession(now: number) {
  const state = regime(now);
  let next: number | null = null;
  if (state !== "open") for (let t = now - (now % 300) + 300; t < now + 5 * 86_400; t += 300) if (inRegularSession(t)) { next = t; break; }
  return { state, next };
}
