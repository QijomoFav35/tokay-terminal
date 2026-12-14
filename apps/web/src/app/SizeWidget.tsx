"use client";
/**
 * The landing page's live sizing card. For the chosen market it takes the
 * research entry band and stop and shows the largest position a loss budget
 * allows at that stop, after the engine's assumed 0.2% round-trip cost. The
 * desk then adds the live Jupiter route cost to the same math.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { TokenIcon } from "@/components/TokenIcon";

export interface WidgetRow {
  symbol: string;
  name: string;
  logo: string | null;
  price: number | null;
  change: number | null;
  state: string;
  direction: "long" | "short" | "none";
  setup: { entryLow: number; entryHigh: number; stop: number; target: number | null; netRR: number | null } | null;
  reason: string | null;
}

const COST = 0.002;
const STOPS = [50, 100, 250, 500, 1000];
const STATE: Record<string, string> = { ready: "Ready", wait: "Wait", skip: "Skip", unavailable: "Unavailable" };
const money = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const lvl = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v.toFixed(2));

export function SizeWidget({ rows }: { rows: WidgetRow[] }) {
  const ordered = useMemo(() => [...rows].sort((a, b) => Number(!!b.setup) - Number(!!a.setup)), [rows]);
  const [symbol, setSymbol] = useState(ordered[0]?.symbol ?? "NVDAx");
  const [budget, setBudget] = useState(100);
  const r = rows.find((x) => x.symbol === symbol) ?? ordered[0];

  const math = useMemo(() => {
    if (!r?.setup) return null;
    const mid = (r.setup.entryLow + r.setup.entryHigh) / 2;
    const riskPct = (Math.abs(mid - r.setup.stop) + COST * mid) / mid;
    return { mid, riskPct, position: budget / riskPct };
  }, [r, budget]);

  return (
    <div className="widget">
      <label className="wl">Market</label>
      <div className="chips" role="group" aria-label="Market">
        {ordered.slice(0, 8).map((x) => (
          <button key={x.symbol} className={x.symbol === symbol ? "on" : ""} aria-pressed={x.symbol === symbol} onClick={() => setSymbol(x.symbol)}>
            <TokenIcon symbol={x.symbol} src={x.logo} size={18} />{x.symbol}
          </button>
        ))}
      </div>

      <div className="between">
        <label className="wl" htmlFor="budget">Loss budget</label>
        <b className="big">{money(budget)}</b>
      </div>
      <input id="budget" type="range" min={0} max={STOPS.length - 1} step={1} value={STOPS.indexOf(budget)} onChange={(e) => setBudget(STOPS[Number(e.target.value)])} aria-valuetext={money(budget)} />
      <div className="ticks">{STOPS.map((v) => <span key={v} className={v === budget ? "on" : ""}>{money(v)}</span>)}</div>

      <div className="cards">
        <div><small>Largest position at the stop</small><b>{math ? money(math.position) : "—"}</b></div>
        <div><small>Research state</small><b className={`st ${r?.state}`}>{r ? `${r.direction !== "none" ? `${r.direction} · ` : ""}${STATE[r.state] ?? r.state}` : "—"}</b></div>
      </div>

      {r?.setup ? (
        <p className="levels">
          Entry {lvl(r.setup.entryLow)}–{lvl(r.setup.entryHigh)} · stop <span className="neg">{lvl(r.setup.stop)}</span>
          {r.setup.target !== null && <> · target <span className="pos">{lvl(r.setup.target)}</span></>}
          {r.setup.netRR !== null && <> · {r.setup.netRR}R after costs</>}
        </p>
      ) : (
        <p className="levels">No setup on {r?.symbol} right now{r?.reason ? `: ${r.reason}` : "."}</p>
      )}

      <Link className="cta" href={`/desk?symbol=${r?.symbol ?? ""}&budget=${budget}`}>Check {r?.symbol} on the desk</Link>
      <p className="fine">Sized before the live route cost, which the desk adds from a Jupiter quote.</p>
    </div>
  );
}
