import type React from "react";
/**
 * Profit or loss at expiry for a capped option, against the settlement price. The loss
 * floor is the total cost; the profit ceiling is the cap minus the cost. Pure SVG.
 */
export function PayoffChart({ side, strike, width, cost, maxPayout, spot, size }: {
  side: "call" | "put"; strike: number; width: number; cost: number; maxPayout: number; spot: number; size: number;
}) {
  const W = 640, H = 280, pad = { l: 70, r: 16, t: 22, b: 40 };
  const lo = Math.min(spot, side === "call" ? strike : strike - width) - width * 0.8;
  const hi = Math.max(spot, side === "call" ? strike + width : strike) + width * 0.8;
  const pnl = (s: number) => Math.min(Math.max(side === "call" ? s - strike : strike - s, 0), width) * size - cost;
  const top = maxPayout - cost, bottom = -cost;
  const y0 = bottom - (top - bottom) * 0.12, y1 = top + (top - bottom) * 0.12;
  const x = (s: number) => pad.l + ((s - lo) / (hi - lo)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  const kinks = side === "call" ? [lo, strike, strike + width, hi] : [lo, strike - width, strike, hi];
  const breakeven = side === "call" ? strike + cost / size : strike - cost / size;
  const money = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(v).toFixed(2)}`;
  const zeroY = y(0);
  // Paths keep the same commands for every contract, so the CSS `d` property can ease between them.
  const line = "M" + kinks.map((s) => `${x(s).toFixed(1)},${y(pnl(s)).toFixed(1)}`).join("L");
  const area = `M${x(lo).toFixed(1)},${zeroY.toFixed(1)}L${line.slice(1)}L${x(hi).toFixed(1)},${zeroY.toFixed(1)}Z`;
  const ease = (d: string) => ({ d: `path("${d}")` }) as React.CSSProperties;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="op-chart" role="img" aria-label={`Profit at expiry: lose at most ${money(bottom)}, win at most ${money(top)}, breakeven ${breakeven.toFixed(2)}`}>
      <defs>
        <clipPath id="above"><rect x="0" y="0" width={W} height={zeroY} /></clipPath>
        <clipPath id="below"><rect x="0" y={zeroY} width={W} height={H - zeroY} /></clipPath>
      </defs>
      <line x1={pad.l} x2={W - pad.r} y1={zeroY} y2={zeroY} className="op-zero" />
      <path d={area} style={ease(area)} className="op-win op-ease" clipPath="url(#above)" />
      <path d={area} style={ease(area)} className="op-lose op-ease" clipPath="url(#below)" />
      <path d={line} style={ease(line)} className="op-line op-ease" />
      {Math.abs(y(top) - zeroY) >= 14 && <text x={pad.l - 8} y={y(top) + 4} className="op-ylab" textAnchor="end">{money(top)}</text>}
      <text x={pad.l - 8} y={Math.max(y(bottom), zeroY + 14) + 4} className="op-ylab" textAnchor="end">{money(bottom)}</text>
      <text x={pad.l - 8} y={zeroY + 4} className="op-ylab" textAnchor="end">$0</text>
      <line x1={x(spot)} x2={x(spot)} y1={pad.t} y2={H - pad.b} className="op-spot" />
      <text x={x(spot)} y={H - 12} className="op-xlab op-xlab-spot" textAnchor="middle">now {spot.toFixed(2)}</text>
      <circle cx={x(breakeven)} cy={zeroY} r={4.5} className="op-be op-ease" style={{ cx: x(breakeven), cy: zeroY } as React.CSSProperties} />
      <text x={x(breakeven) + (side === "call" ? 10 : -10)} y={zeroY + 22} className="op-xlab" textAnchor={side === "call" ? "start" : "end"}>breakeven {breakeven.toFixed(2)}</text>
    </svg>
  );
}
