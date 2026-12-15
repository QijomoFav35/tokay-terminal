import type React from "react";
import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CategoryHead } from "@/components/MarketGrid";

export const metadata: Metadata = { title: "Track record · Tokay" };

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
  if (!v1) return <p className="mk-lede">The backtest report is not on this server.</p>;
  const day = (s: string) => new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return (
    <div>
      <CategoryHead title="Track record" color="var(--acc)">
        <p>Every rule Tokay uses was replayed on CoinGecko history for all 17 markets, from {day(v1.window.from)} to {day(v1.window.to)}. Rules were tuned only on the earlier part and judged on the period after {day(v1.window.outOfSampleFrom)}, which they never saw. Results are after costs, and losses are shown.</p>
        <p>R is the amount risked on a trade. +0.1R per trade means a trader risking $100 each time would make $10 per trade on average.</p>
      </CategoryHead>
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
