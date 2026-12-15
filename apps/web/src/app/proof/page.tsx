import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Tokay · how the prices were tested" };

type Sum = { contracts: number; poolResultPerContractUsd: number; ci95: [number, number]; poolMarginPctOfPremium: number | null };
type Split = { training: Sum; after: Sum };
interface Replay {
  generatedAt: string; splitAt: string; overall: Split; byExpiry: Record<string, Split>; bySymbol: Record<string, Split>;
  fittedMarkupByExpiry: Record<string, { markup: number }>; calibrationAfter: { bucket: string; contracts: number; predictedPct: number | null; actualPct: number | null }[];
  calibrationTraining: { bucket: string; contracts: number; predictedPct: number | null; actualPct: number | null }[];
  shipGate: { maxCalibrationErrorPts: number; passed: boolean };
}
interface FairValueStudy { overpriced: { hours: number; avgTokenMinusPerpPct: number; shareWherePremiumShrankPct: number; avgPremiumPct: number } }

function load<T>(dir: string, name: string): T | null {
  for (const base of [join(process.cwd(), "proofs", dir), join(process.cwd(), "..", "..", "proofs", dir)]) {
    try { return JSON.parse(readFileSync(join(base, name), "utf8")) as T; } catch { /* next */ }
  }
  return null;
}

const money = (v: number) => `${v < 0 ? "−" : "+"}$${Math.abs(v).toFixed(2)}`;
const day = (s: string) => new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function Proof() {
  const r = load<Replay>("options", "pricing-replay.json");
  const fv = load<FairValueStudy>("backtest", "fair-value.json");
  if (!r) return <div className="op-wrap"><p>The pricing replay is missing from this build.</p></div>;
  const a = r.overall.after;
  return (
    <div className="op-wrap op-proof">
      <section className="op-hero">
        <h1>How the prices were tested</h1>
        <p>
          Before any price went on this site, every contract we list was sold, in a replay, at every hour from May 20 to {day(r.generatedAt)}, on all 11 stocks,
          using only data available at that hour, then settled on what the stock actually did. The pricing was tuned on the months up to {day(r.splitAt)} and
          then left alone. The numbers below are from the months after, which the pricing never saw.
        </p>
      </section>

      <div className="op-stats">
        <div className="op-stat"><b>{a.contracts.toLocaleString()}</b><span>contracts replayed after {day(r.splitAt)}</span></div>
        <div className="op-stat"><b>{money(a.poolResultPerContractUsd)}</b><span>pool result per contract, 95% range {money(a.ci95[0])} to {money(a.ci95[1])}</span></div>
        <div className="op-stat"><b>{r.shipGate.maxCalibrationErrorPts.toFixed(1)} pts</b><span>worst gap between the chance we show and how often contracts paid</span></div>
      </div>

      <section className="op-card">
        <h2>Is the chance shown honest?</h2>
        <p className="op-muted op-pad-x">Contracts grouped by the chance of paying that the ticket would have shown, against how often they actually paid. Months after {day(r.splitAt)}.</p>
        <div className="op-calib" role="img" aria-label="Predicted against actual chance of paying, by bucket">
          {r.calibrationAfter.filter((c) => c.contracts >= 200).map((c) => (
            <div key={c.bucket} className="op-calib-row">
              <span className="op-small">{c.bucket}</span>
              <span className="op-calib-bars">
                <i className="pred" style={{ width: `${c.predictedPct}%` }} />
                <i className="act" style={{ width: `${c.actualPct}%` }} />
              </span>
              <span className="op-small tabular-nums">{c.predictedPct?.toFixed(1)}% shown · {c.actualPct?.toFixed(1)}% paid</span>
            </div>
          ))}
        </div>
      </section>

      <section className="op-card">
        <h2>Can the pool pay everyone?</h2>
        <div className="op-table-wrap">
          <table className="op-table">
            <thead><tr><th>Expiry</th><th className="r">Markup</th><th className="r">Tuning months</th><th className="r">Months after</th><th className="r">95% range after</th></tr></thead>
            <tbody>
              {Object.entries(r.byExpiry).map(([e, s]) => (
                <tr key={e}><td>{e === "1h" ? "1 hour" : "1 day"}</td><td className="r">+{Math.round(r.fittedMarkupByExpiry[e].markup * 1000) / 10} vol pts</td>
                  <td className="r tabular-nums">{money(s.training.poolResultPerContractUsd)}</td><td className="r tabular-nums">{money(s.after.poolResultPerContractUsd)}</td>
                  <td className="r tabular-nums">{money(s.after.ci95[0])} to {money(s.after.ci95[1])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="op-muted op-small op-pad-x">
          On chain the pool also locks the full maximum payout of every contract the moment it is sold, and stops selling once half its capital is locked,
          15% on any one stock or 2% on any one contract. It cannot owe more than it holds.
        </p>
      </section>

      <section className="op-card">
        <h2>What failed, and was cut</h2>
        <ul className="op-list">
          <li><b>1-week contracts.</b> They made money for the pool in the tuning months and lost it in the months after, on both volatility models tried. Not listed.</li>
          <li><b>One volatility for every hour.</b> It expected moves about 7 points bigger than happened near the money, because stocks barely move at night and on weekends even though their perps trade. Replaced by a separate estimate for each hour of the day, weekdays and weekends apart.</li>
          <li><b>Known difference.</b> The replay settles on hourly closes; live contracts settle on a 30-minute average, which moves slightly less. That tilts 1-hour contracts a little in the pool&apos;s favour.</li>
        </ul>
      </section>

      {fv && (
        <section className="op-card">
          <h2>Why settle on the share, not the token</h2>
          <p className="op-pad-x">
            Over {fv.overpriced.hours.toLocaleString()} hours since May 20, xStocks traded more than 0.5% above the perp that tracks their share, by {fv.overpriced.avgPremiumPct.toFixed(2)}% on average.
            Bought then, the token did {Math.abs(fv.overpriced.avgTokenMinusPerpPct).toFixed(2)}% worse than the share over the next day, and the gap shrank {fv.overpriced.shareWherePremiumShrankPct.toFixed(0)}% of the time.
            An option settled on the token would carry that drift. Ours settle on the share&apos;s price.
          </p>
        </section>
      )}

      <p className="op-muted op-small">
        Rerun it yourself: <code>npx tsx scripts/backtest-options.ts</code> writes <code>proofs/options/pricing-replay.json</code>. Program and tests: <code>programs/options</code>.{" "}
        <Link href="https://github.com/QijomoFav35/tokay-terminal">Code</Link>
      </p>
    </div>
  );
}
