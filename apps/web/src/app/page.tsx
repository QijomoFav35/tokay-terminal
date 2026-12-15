import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MARKETS, eligibilityAt } from "@tokay/research";
import { getAllResearch } from "@/lib/research";
import { marketLogos } from "@/lib/logos";
import { allStats, liveFairValue } from "@/lib/desk";
import { usSession } from "@/lib/categories";
import { Screener, type ScreenRow } from "./Screener";
import "./screener.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Tokay · Are you overpaying for that tokenized stock?",
  description: "Every xStock on Solana against the price of its real share, from CoinGecko data. Size a trade to your loss budget and buy with your stop and target set.",
};

const STOCKS = MARKETS.filter((m) => m.kind === "stock");
const ET = (t: number) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (sp.symbol || sp.size || sp.budget) redirect(`/desk?${new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString()}`);

  const [research, stats, logos, fairs] = await Promise.all([
    getAllResearch().catch(() => []),
    allStats().catch(() => ({}) as Awaited<ReturnType<typeof allStats>>),
    marketLogos(),
    Promise.all(STOCKS.map((m) => liveFairValue(m.symbol).catch(() => null))),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const rows: ScreenRow[] = STOCKS.map((m, i) => {
    const r = research.find((x) => x.symbol === m.symbol);
    const st = stats[m.symbol];
    const px = st?.price ?? r?.reference_price ?? null;
    const fair = fairs[i]?.usd ?? null;
    return {
      symbol: m.symbol, name: m.name, logo: logos[m.symbol] ?? null,
      price: px, change24h: st?.change24hPct ?? r?.analysis.change24hPct ?? null, volume24h: st?.volume24h ?? null, marketCap: st?.marketCap ?? null,
      fair, premium: px !== null && fair ? (px / fair - 1) * 100 : null,
      setup: (r ? eligibilityAt(r, now).state : "unavailable") as ScreenRow["setup"],
      side: r?.decision.includes("long") ? "long" : r?.decision.includes("short") ? "short" : null,
    };
  });
  const over = rows.filter((r) => r.premium !== null && r.premium > 0.5).length;
  const s = usSession(now);
  const STATE: Record<string, string> = { open: "US market open", "pre-market": "US pre-market", "after-hours": "US after hours", overnight: "US market closed", weekend: "US market closed for the weekend" };

  return (
    <div className="sc-page">
      <header className="sc-head">
        <div>
          <h1>Are you overpaying for that tokenized stock?</h1>
          <p>Every xStock on Solana against the live price of its real share, from CoinGecko. Pick one to size a trade to what you can afford to lose, see the cost to get out, and buy with your stop and target set.</p>
        </div>
        <dl className="sc-facts">
          <div><dt>Tokenized stocks</dt><dd>{rows.length}</dd></div>
          <div><dt>Overpriced now</dt><dd className={over ? "neg" : ""}>{over}</dd></div>
          <div><dt>{STATE[s.state]}</dt><dd className="small">{s.state === "open" ? "Shares trading" : s.next ? `Opens ${ET(s.next)} ET` : "—"}</dd></div>
        </dl>
      </header>
      <Screener rows={rows} />
      <p className="sc-proof">Why it matters: since May 2026, an xStock bought more than 0.5% above its real share did 0.90% worse than the share over the next day on average, and the gap shrank 88% of the time. <a href="/track-record">See the test</a>.</p>
      <p className="sc-foot">Prices, volume and market cap: CoinGecko /coins/markets. Fair value: the live price of the perp tracking the real share on Hyperliquid, with any perp CoinGecko /derivatives lists for it (median). GLDx, SPYx and QQQx have no exact perp. Overpriced means more than 0.5% above fair value; the desk holds a buy there until the gap closes.</p>
    </div>
  );
}
