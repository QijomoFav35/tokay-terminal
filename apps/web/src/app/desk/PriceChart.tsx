"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { bollinger, rsi, sma } from "@tokay/research/indicators";

export type Timeframe = "h1" | "h4" | "d1" | "w1";
export interface Studies { ma: boolean; bb: boolean; rsi: boolean }
const MA_COL = { ma20: "#5b9bff", ma50: "#f5b84b" };
const BB_COL = "#a78bfa";
interface Candle { t: number; o: number; h: number; l: number; c: number }
interface Setup { entry_low: number; entry_high: number; stop_loss: number; targets: { label?: string; price: number }[] }

const SHOW: Record<Timeframe, number> = { h1: 120, h4: 120, d1: 120, w1: 60 };
const fmt = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));

/**
 * Candles from CoinGecko with the research levels drawn on top. The levels are
 * the shared research's; nothing here is personal or simulated.
 */
export function PriceChart({ candles, tf, line, setup, direction, reference, studies }: {
  candles: Candle[]; tf: Timeframe; line: boolean; setup: Setup | null; direction: string; reference: number | null; studies: Studies;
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
  // Indicators run over the whole history, then are cut to the visible window,
  // so the first visible candles carry real values rather than a warm-up gap.
  const ind = useMemo(() => {
    const closes = candles.map((c) => c.c);
    const off = candles.length - Math.min(candles.length, SHOW[tf]);
    const cut = (a: number[]) => a.slice(off);
    const bb = bollinger(closes, 20, 2);
    return { ma20: cut(sma(closes, 20)), ma50: cut(sma(closes, 50)), bbU: cut(bb.upper), bbL: cut(bb.lower), rsi: cut(rsi(closes, 14)) };
  }, [candles, tf]);
  const narrow = w < 520;
  const padR = 64, padB = 22, padT = 10;
  const rsiH = studies.rsi ? Math.round(Math.min(110, Math.max(64, (h - padB - padT) * 0.24))) : 0;
  const gap = studies.rsi ? 10 : 0;
  const plotW = w - padR, plotH = h - padB - padT - rsiH - gap;
  const rsiTop = padT + plotH + gap;
  const fin = (a: number[]) => a.filter((v) => Number.isFinite(v));
  const studyVals = [...(studies.ma ? [...fin(ind.ma20), ...fin(ind.ma50)] : []), ...(studies.bb ? [...fin(ind.bbU), ...fin(ind.bbL)] : [])];

  const levels = setup ? [setup.entry_low, setup.entry_high, setup.stop_loss, ...setup.targets.map((t) => t.price)] : [];
  const lo0 = Math.min(...data.map((c) => c.l), ...studyVals), hi0 = Math.max(...data.map((c) => c.h), ...studyVals);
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
  const path = (a: number[]) => {
    let d = "";
    a.forEach((v, i) => { if (Number.isFinite(v)) d += `${d && Number.isFinite(a[i - 1]) ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
    return d;
  };
  const ry = (v: number) => rsiTop + (1 - v / 100) * rsiH;
  const rsiPath = () => {
    let d = "";
    ind.rsi.forEach((v, i) => { if (Number.isFinite(v)) d += `${d && Number.isFinite(ind.rsi[i - 1]) ? "L" : "M"}${x(i).toFixed(1)},${ry(v).toFixed(1)}`; });
    return d;
  };
  const at = hover ?? data.length - 1;
  const show = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? fmt(v) : "—");
  const bbArea = (() => {
    const idx = ind.bbU.map((v, i) => (Number.isFinite(v) && Number.isFinite(ind.bbL[i]) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return "";
    return `M${idx.map((i) => `${x(i).toFixed(1)},${y(ind.bbU[i]).toFixed(1)}`).join("L")}L${[...idx].reverse().map((i) => `${x(i).toFixed(1)},${y(ind.bbL[i]).toFixed(1)}`).join("L")}Z`;
  })();
  const longSide = direction !== "short";

  const tag = (v: number, text: string, color: string, right = false) => (
    <g key={text + v}>
      <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} stroke={color} strokeDasharray="5 4" strokeWidth={1.2} />
      <rect x={plotW + 2} y={y(v) - 9} width={padR - 4} height={18} rx={4} fill={color} />
      <text x={plotW + 6} y={y(v) + 4} fontSize={10.5} fill="white" fontWeight={600}>{fmt(v)}</text>
      {!narrow && <text x={right ? plotW - 6 : 6} y={y(v) - 4} fontSize={10.5} fill={color} fontWeight={650} textAnchor={right ? "end" : "start"}>{text}</text>}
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
            <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} stroke="#26344f" />
            <text x={plotW + 6} y={y(v) + 4} fontSize={10} fill="#7487a3">{fmt(v)}</text>
          </g>
        ))}
        {[0.1, 0.35, 0.6, 0.85].map((f) => {
          const i = Math.floor(f * (data.length - 1));
          return <text key={f} x={x(i)} y={h - 6} fontSize={10} fill="#7487a3" textAnchor="middle">{tLabel(data[i].t)}</text>;
        })}
        {setup && (
          <rect x={0} width={plotW} y={y(Math.max(setup.entry_low, setup.entry_high))} height={Math.max(1, Math.abs(y(setup.entry_low) - y(setup.entry_high)))} fill={longSide ? "#2bc48a18" : "#ff6b7818"} />
        )}
        {studies.bb && bbArea && (
          <g aria-hidden>
            <path d={bbArea} fill={`${BB_COL}14`} />
            <path d={path(ind.bbU)} fill="none" stroke={BB_COL} strokeWidth={1} opacity={0.75} />
            <path d={path(ind.bbL)} fill="none" stroke={BB_COL} strokeWidth={1} opacity={0.75} />
          </g>
        )}
        {line ? (
          <polyline fill="none" stroke="#2bc48a" strokeWidth={1.6} points={data.map((c, i) => `${x(i)},${y(c.c)}`).join(" ")} />
        ) : (
          data.map((c, i) => {
            const up = c.c >= c.o;
            const col = up ? "#2bc48a" : "#ff6b78";
            return (
              <g key={c.t}>
                <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={col} />
                <rect x={x(i) - bodyW / 2} width={bodyW} y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} fill={col} />
              </g>
            );
          })
        )}
        {studies.ma && (
          <g aria-hidden>
            <path d={path(ind.ma20)} fill="none" stroke={MA_COL.ma20} strokeWidth={1.4} />
            <path d={path(ind.ma50)} fill="none" stroke={MA_COL.ma50} strokeWidth={1.4} />
          </g>
        )}
        {studies.rsi && (
          <g aria-label="RSI 14 panel">
            <rect x={0} y={rsiTop} width={plotW} height={rsiH} fill="#121d31" stroke="#26344f" />
            <rect x={0} y={ry(70)} width={plotW} height={ry(30) - ry(70)} fill="#a78bfa0d" />
            {[30, 70].map((v) => (
              <g key={v}>
                <line x1={0} x2={plotW} y1={ry(v)} y2={ry(v)} stroke="#26344f" strokeDasharray="4 4" />
                <text x={plotW + 6} y={ry(v) + 4} fontSize={10} fill="#7487a3">{v}</text>
              </g>
            ))}
            <path d={rsiPath()} fill="none" stroke={BB_COL} strokeWidth={1.4} />
            <text x={6} y={rsiTop + 13} fontSize={10.5} fill="#93a3bc" fontWeight={600}>RSI 14 {Number.isFinite(ind.rsi[at]) ? ind.rsi[at].toFixed(1) : "—"}</text>
          </g>
        )}
        {setup && within.includes(setup.stop_loss) && tag(setup.stop_loss, "Stop", "#ff6b78")}
        {setup && setup.targets.filter((t) => within.includes(t.price)).map((t, i) => tag(t.price, t.label ?? `T${i + 1}`, "#2bc48a"))}
        {setup && !narrow && within.includes(setup.entry_high) && <text x={6} y={y(Math.max(setup.entry_low, setup.entry_high)) + 13} fontSize={10.5} fill={longSide ? "#2bc48a" : "#ff6b78"} fontWeight={650}>Entry band</text>}
        {reference !== null && tag(reference, "Now", "#7aa7ff", true)}
        {hc && <line x1={x(hover!)} x2={x(hover!)} y1={padT} y2={studies.rsi ? rsiTop + rsiH : padT + plotH} stroke="#7487a3" strokeDasharray="3 3" />}
      </svg>
      {hc && (
        <div className="readout">
          {new Date(hc.t * 1000).toLocaleString()} · O {fmt(hc.o)} H {fmt(hc.h)} L {fmt(hc.l)} C {fmt(hc.c)}
        </div>
      )}
      {narrow && (setup || reference !== null) && (
        <div className="levels-legend" aria-label="Chart lines">
          {reference !== null && <span><i style={{ background: "#7aa7ff" }} />Now</span>}
          {setup && <span><i style={{ background: longSide ? "#2bc48a40" : "#ff6b7840" }} />Entry band</span>}
          {setup && <span><i style={{ background: "#ff6b78" }} />Stop</span>}
          {setup && <span><i style={{ background: "#2bc48a" }} />Target</span>}
        </div>
      )}
      {(studies.ma || studies.bb) && (
        <div className="studies-legend" aria-label="Indicator values">
          {studies.ma && <span style={{ color: MA_COL.ma20 }}>MA20 {show(ind.ma20[at])}</span>}
          {studies.ma && <span style={{ color: MA_COL.ma50 }}>MA50 {show(ind.ma50[at])}</span>}
          {studies.bb && <span style={{ color: BB_COL }}>BB(20,2) {show(ind.bbU[at])} / {show(ind.bbL[at])}</span>}
        </div>
      )}
      {setup && levels.some((v) => !within.includes(v)) && (
        <div className="readout" style={{ top: "auto", bottom: 28 + rsiH + gap }}>Some levels are off-scale; see the Trade check for their values.</div>
      )}
    </div>
  );
}
