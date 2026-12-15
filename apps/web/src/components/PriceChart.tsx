"use client";
import { useEffect, useState } from "react";

/** Hourly closes over the last 48 hours, with the change since the first point. */
export function PriceChart({ symbol, spot }: { symbol: string; spot: number }) {
  const [pts, setPts] = useState<{ t: number; p: number }[] | null>(null);
  useEffect(() => {
    let live = true;
    setPts(null);
    fetch(`/api/options/history?symbol=${symbol}`).then((r) => r.json()).then((j) => { if (live) setPts(j.points ?? []); }).catch(() => live && setPts([]));
    return () => { live = false; };
  }, [symbol]);
  if (!pts) return <div className="op-chart op-skeleton" />;
  if (pts.length < 2) return <div className="op-chart op-muted op-pad">No price history right now.</div>;
  const W = 560, Hh = 220, pad = { l: 52, r: 12, t: 14, b: 26 };
  const all = [...pts.map((x) => x.p), spot];
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const x = (i: number) => pad.l + (i / (pts.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / span) * (Hh - pad.t - pad.b);
  const d = pts.map((q, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(q.p).toFixed(1)}`).join("");
  const chg = (spot / pts[0].p - 1) * 100;
  const fmt = (v: number) => `$${v.toFixed(2)}`;
  return (
    <div>
      <svg className="op-pricechart" viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label={`Price over the last 48 hours, ${chg >= 0 ? "up" : "down"} ${Math.abs(chg).toFixed(2)}%`}>
        <text x={pad.l - 8} y={y(hi) + 4} textAnchor="end">{fmt(hi)}</text>
        <text x={pad.l - 8} y={y(lo) + 4} textAnchor="end">{fmt(lo)}</text>
        <path d={d} />
        <text x={pad.l} y={Hh - 6}>48 h ago</text>
        <text x={W - pad.r} y={Hh - 6} textAnchor="end">now</text>
      </svg>
      <div className="op-muted op-small">Last 48 hours, hourly closes of the Hyperliquid stock perp: <b className={chg >= 0 ? "pos" : "neg"}>{chg >= 0 ? "+" : "−"}{Math.abs(chg).toFixed(2)}%</b></div>
    </div>
  );
}
