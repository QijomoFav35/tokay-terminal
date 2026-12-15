import type React from "react";
import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CategoryHead } from "@/components/MarketGrid";

export const metadata: Metadata = { title: "Track record · Tokay" };

type FvB = { hours: number; avgPremiumPct: number | null; avgPremiumAfterPct: number | null; avgTokenMinusPerpPct: number | null; shareWherePremiumShrankPct: number | null };
type Stats = { trades: number; winRate: number | null; avgR: number | null; totalR: number; profitFactor: number | null; maxDrawdownR: number; avgRCI95: [number, number] | null };
function load<T>(name: string): T | null {
  for (const base of [join(process.cwd(), "proofs", "backtest"), join(process.cwd(), "..", "..", "proofs", "backtest")]) {
    try { return JSON.parse(readFileSync(join(base, name), "utf8")) as T; } catch { /* try the next location */ }
  }
  return null;
}
const r = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(3)}R`);
const pc = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1)}%`);

function Card({ title, note, s, verdict }: { title: string; note: string; s: Stats; verdict: React.ReactNode }) {
  return (
    <div className="tr-card">
      <h3>{title}</h3>
      <p>{note}</p>
      <dl>
        <dt>Filled trades</dt><dd>{s.trades.toLocaleString("en-US")}</dd>
        <dt>Win rate</dt><dd>{pc(s.winRate)}</dd>
        <dt>Average per trade, after costs</dt><dd className={(s.avgR ?? 0) >= 0 ? "pos" : "neg"}>{r(s.avgR)}</dd>
        <dt>95% range of that average</dt><dd>{s.avgRCI95 ? `${r(s.avgRCI95[0])} to ${r(s.avgRCI95[1])}` : "—"}</dd>
        <dt>Profit factor</dt><dd>{s.profitFactor?.toFixed(2) ?? "—"}</dd>
        <dt>Worst drawdown</dt><dd>{s.maxDrawdownR.toFixed(1)}R</dd>
      </dl>
      <div className="tr-verdict">{verdict}</div>
    </div>
  );
}

export default function TrackRecord() {
  const v1 = load<{ window: { from: string; to: string; outOfSampleFrom: string }; inSample: Stats; outOfSample: Stats; rules: string[] }>("research-replay.json");
  const v2 = load<{ chosen: { label: string; inSample: Stats; outOfSample: Stats } | null; variantsPositiveOutOfSample: string }>("strategy-v2.json");
  const fv = load<{ overpriced: FvB; overpricedWithoutAMDx: FvB; fair: FvB; discount: FvB; horizonHours: number; perSymbol: Record<string, { firstHour: string | null }> }>("fair-value.json");
  if (!v1) return <p className="mk-lede">The backtest report is not on this server.</p>;
  const day = (s: string) => new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return (
    <div>
      <CategoryHead title="Track record" color="var(--acc)">
        <p>Every rule Tokay uses was tested on real price history. The research engine was replayed on CoinGecko history for all 17 markets, from {day(v1.window.from)} to {day(v1.window.to)}. Rules were tuned only on the earlier part and judged on the period after {day(v1.window.outOfSampleFrom)}, which they never saw. Results are after costs, and losses are shown.</p>
        <p>R is the amount risked on a trade. +0.1R per trade means a trader risking $100 each time would make $10 per trade on average.</p>
      </CategoryHead>
      {fv && (
        <section style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 24, fontWeight: 680, letterSpacing: "-0.02em", margin: "0 0 6px" }}>Buying above fair value cost buyers</h2>
          <p className="mk-lede" style={{ marginTop: 0 }}>Every hour since May 20, 2026, each xStock&apos;s CoinGecko price against the Hyperliquid perp on the same share, and the same gap {fv.horizonHours} hours later. This is the rule the desk enforces.</p>
          <div className="tr-cards">
            {([["Bought more than 0.5% above fair value", fv.overpriced, "neg"], ["Same, without AMDx", fv.overpricedWithoutAMDx, "neg"], ["Bought within 0.5% of fair value", fv.fair, ""], ["Bought more than 0.5% below fair value", fv.discount, "pos"]] as const).map(([title, b, cls]) => (
              <div className="tr-card" key={title}>
                <h3>{title}</h3>
                <dl>
                  <dt>Hours</dt><dd>{b.hours.toLocaleString("en-US")}</dd>
                  <dt>Average premium paid</dt><dd>{b.avgPremiumPct?.toFixed(2)}%</dd>
                  <dt>Premium {fv.horizonHours}h later</dt><dd>{b.avgPremiumAfterPct?.toFixed(2)}%</dd>
                  <dt>Token vs the real share, next {fv.horizonHours}h</dt><dd className={cls}>{b.avgTokenMinusPerpPct !== null ? `${b.avgTokenMinusPerpPct >= 0 ? "+" : ""}${b.avgTokenMinusPerpPct.toFixed(2)}%` : "—"}</dd>
                  <dt>Gap shrank</dt><dd>{b.shareWherePremiumShrankPct?.toFixed(1)}% of hours</dd>
                </dl>
              </div>
            ))}
          </div>
          <p className="mk-lede" style={{ fontSize: 14 }}>All 11 stocks with an exact perp underperformed after trading above fair value. Hourly observations overlap, so they are not independent samples. Rerun: <code>npx tsx scripts/backtest-fair-value.ts</code>.</p>
        </section>
      )}
      <h2 style={{ fontSize: 24, fontWeight: 680, letterSpacing: "-0.02em", margin: "8px 0 12px" }}>Research engine replays</h2>
      <div className="tr-cards">
        <Card title="Live engine, unseen period" note="The research engine running on the site today." s={v1.outOfSample}
          verdict={<>Around break-even. The range includes zero, so this is not proof of an edge.</>} />
        <Card title="Live engine, tuning period" note="The same rules on the earlier history." s={v1.inSample}
          verdict={<span className="neg">Lost money in this period.</span>} />
        {v2?.chosen && (
          <Card title="4-hour pattern strategy, unseen period" note={`Engulfing, hammer and breakout patterns on 4-hour candles with a daily trend filter and RSI confirmation. Best of 36 variants on the earlier data: ${v2.chosen.label}.`} s={v2.chosen.outOfSample}
            verdict={<span className="neg">Rejected: {v2.variantsPositiveOutOfSample} variants made money on the unseen period. Not used on the site.</span>} />
        )}
      </div>
      <section className="mk-section">
        <h2>How a trade is scored</h2>
        <ul className="mk-lede" style={{ paddingLeft: 20 }}>{v1.rules.map((x) => <li key={x}>{x}</li>)}</ul>
        <p className="mk-lede">Rerun it yourself: <code>npx tsx scripts/backtest-research.ts</code> and <code>npx tsx scripts/tune-v2.ts</code> in the repository.</p>
      </section>
    </div>
  );
}
