import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import { Ban, Gauge, Landmark, Scale, Target, Terminal, TrendingUp } from "lucide-react";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Proof", description: "How Tokay's option prices were tested: 554,540 contracts replayed on months the pricing never saw, with calibration and pool results.", alternates: { canonical: "/proof" }, openGraph: { title: "Proof · Tokay", description: "How Tokay's option prices were tested: 554,540 contracts replayed on months the pricing never saw, with calibration and pool results.", url: "/proof", images: ["/opengraph-image"] } };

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
        <p>Every listed contract replayed hourly, May 20 to {day(r.generatedAt)}, using only data known at the time. Tuned up to {day(r.splitAt)}; scored on the months after.</p>
      </section>

      <div className="op-stats">
        <div className="op-stat"><Target aria-hidden /><b>{a.contracts.toLocaleString()}</b><span>Contracts scored</span></div>
        <div className="op-stat"><TrendingUp aria-hidden /><b>{money(a.poolResultPerContractUsd)}</b><span>Pool per contract ({money(a.ci95[0])} to {money(a.ci95[1])}, 95%)</span></div>
        <div className="op-stat"><Gauge aria-hidden /><b>{r.shipGate.maxCalibrationErrorPts.toFixed(1)} pts</b><span>Worst gap, odds shown vs paid</span></div>
      </div>

      <section className="op-card">
        <h2><Scale aria-hidden className="op-h-ic" />Odds shown vs how often they paid</h2>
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
        <h2><Landmark aria-hidden className="op-h-ic" />Pool result by expiry</h2>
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
        <p className="op-muted op-small op-pad-x">On chain, every payout is locked at sale. Caps: 2% per contract, 15% per stock, 50% total.</p>
      </section>

      <section className="op-card">
        <h2><Ban aria-hidden className="op-h-ic" />What failed, and was cut</h2>
        <ul className="op-list">
          <li><b>1-week contracts.</b> Profitable in tuning, lost money after. Not listed.</li>
          <li><b>One volatility for all hours.</b> Odds off by about 7 points, since stocks barely move at night. Now estimated per hour, weekdays and weekends apart.</li>
          <li><b>Known gap.</b> The replay settles on hourly closes, live contracts on a 30-minute average; this slightly favours the pool on 1-hour contracts.</li>
        </ul>
      </section>

      {fv && (
        <section className="op-card">
          <h2>Why settle on the share</h2>
          <p className="op-pad-x">When xStocks traded 0.5%+ above their perp, the token did {Math.abs(fv.overpriced.avgTokenMinusPerpPct).toFixed(2)}% worse than the share over the next day ({fv.overpriced.hours.toLocaleString()} hours since May 20).</p>
        </section>
      )}

      <p className="op-muted op-small">
        <Terminal aria-hidden size={14} style={{ verticalAlign: "-2px" }} /> Rerun: <code>npx tsx scripts/backtest-options.ts</code>{" "}
        <Link href="https://github.com/QijomoFav35/tokay-terminal">Code</Link>
      </p>
    </div>
  );
}
