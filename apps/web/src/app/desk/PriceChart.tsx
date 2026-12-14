"use client";
import { useEffect, useMemo, useRef, useState } from "react";

export type Timeframe = "h1" | "h4" | "d1" | "w1";
interface Candle { t: number; o: number; h: number; l: number; c: number }
interface Setup { entry_low: number; entry_high: number; stop_loss: number; targets: { label?: string; price: number }[] }

const SHOW: Record<Timeframe, number> = { h1: 120, h4: 120, d1: 120, w1: 60 };
const fmt = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));

/**
 * Candles from CoinGecko with the research levels drawn on top. The levels are
 * the shared research's; nothing here is personal or simulated.
 */
export function PriceChart({ candles, tf, line, setup, direction, reference }: {
  candles: Candle[]; tf: Timeframe; line: boolean; setup: Setup | null; direction: string; reference: number | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [h, setH] = useState(360);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => {
      setW(Math.max(260, e.contentRect.width));
      setH(Math.max(200, e.contentRect.height));
    });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const data = useMemo(() => candles.slice(-SHOW[tf]), [candles, tf]);
  const padR = 64, padB = 22, padT = 10;
  const plotW = w - padR, plotH = h - padB - padT;

  const levels = setup ? [setup.entry_low, setup.entry_high, setup.stop_loss, ...setup.targets.map((t) => t.price)] : [];
  const lo0 = Math.min(...data.map((c) => c.l)), hi0 = Math.max(...data.map((c) => c.h));
  // Include the levels in the range, but never let a far level flatten the candles more than 3x.
  const span0 = hi0 - lo0 || hi0 * 0.01;
  const within = levels.filter((v) => v > lo0 - 1.5 * span0 && v < hi0 + 1.5 * span0);
  const lo = Math.min(lo0, ...within, reference ?? lo0), hi = Math.max(hi0, ...within, reference ?? hi0);
  const m = (hi - lo) * 0.06 || 1;
  const yMin = lo - m, yMax = hi + m;
  const y = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;
  const step = plotW / Math.max(1, data.length);
  const x = (i: number) => i * step + step / 2;
  const bodyW = Math.max(1, Math.min(10, step * 0.62));

  if (!data.length) return <div ref={box} style={{ height: "100%" }} className="pad mut">No candles from CoinGecko for this timeframe.</div>;

  const ticks = Array.from({ length: 5 }, (_, i) => yMin + ((i + 0.5) / 5) * (yMax - yMin));
  const tLabel = (t: number) => {
    const d = new Date(t * 1000);
    return tf === "h1" || tf === "h4" ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  const hc = hover !== null ? data[hover] : null;
  const longSide = direction !== "short";

  const tag = (v: number, text: string, color: string) => (
    <g key={text + v}>
      <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} stroke={color} strokeDasharray="5 4" strokeWidth={1.2} />
      <rect x={plotW + 2} y={y(v) - 9} width={padR - 4} height={18} rx={4} fill={color} />
      <text x={plotW + 6} y={y(v) + 4} fontSize={10.5} fill="white" fontWeight={600}>{fmt(v)}</text>
      <text x={6} y={y(v) - 4} fontSize={10.5} fill={color} fontWeight={650}>{text}</text>
    </g>
  );

  return (
    <div ref={box} style={{ position: "relative", height: "100%" }}>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`${tf} price chart with ${data.length} CoinGecko candles${setup ? ", entry band, stop and targets" : ""}`}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const i = Math.floor(((e.clientX - r.left) / r.width) * w / step);
          setHover(i >= 0 && i < data.length ? i : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} stroke="#eef1ef" />
            <text x={plotW + 6} y={y(v) + 4} fontSize={10} fill="#8a9692">{fmt(v)}</text>
          </g>
        ))}
        {[0.1, 0.35, 0.6, 0.85].map((f) => {
          const i = Math.floor(f * (data.length - 1));
          return <text key={f} x={x(i)} y={h - 6} fontSize={10} fill="#8a9692" textAnchor="middle">{tLabel(data[i].t)}</text>;
        })}
        {setup && (
          <rect x={0} width={plotW} y={y(Math.max(setup.entry_low, setup.entry_high))} height={Math.max(1, Math.abs(y(setup.entry_low) - y(setup.entry_high)))} fill={longSide ? "#007e6018" : "#d3455018"} />
        )}
        {line ? (
          <polyline fill="none" stroke="#007e60" strokeWidth={1.6} points={data.map((c, i) => `${x(i)},${y(c.c)}`).join(" ")} />
        ) : (
          data.map((c, i) => {
            const up = c.c >= c.o;
            const col = up ? "#16a37b" : "#e0525d";
            return (
              <g key={c.t}>
                <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={col} />
                <rect x={x(i) - bodyW / 2} width={bodyW} y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} fill={col} />
              </g>
            );
          })
        )}
        {setup && within.includes(setup.stop_loss) && tag(setup.stop_loss, "Stop", "#d34550")}
        {setup && setup.targets.filter((t) => within.includes(t.price)).map((t, i) => tag(t.price, t.label ?? `T${i + 1}`, "#007e60"))}
        {setup && within.includes(setup.entry_high) && <text x={6} y={y(Math.max(setup.entry_low, setup.entry_high)) + 13} fontSize={10.5} fill={longSide ? "#007e60" : "#d34550"} fontWeight={650}>Entry band</text>}
        {reference !== null && tag(reference, "Now", "#2f5b9a")}
        {hc && <line x1={x(hover!)} x2={x(hover!)} y1={padT} y2={padT + plotH} stroke="#9aa7a3" strokeDasharray="3 3" />}
      </svg>
      {hc && (
        <div className="readout">
          {new Date(hc.t * 1000).toLocaleString()} · O {fmt(hc.o)} H {fmt(hc.h)} L {fmt(hc.l)} C {fmt(hc.c)}
        </div>
      )}
      {setup && levels.some((v) => !within.includes(v)) && (
        <div className="readout" style={{ top: "auto", bottom: 28 }}>Some levels are off-scale; see the Trade check for their values.</div>
      )}
    </div>
  );
}
