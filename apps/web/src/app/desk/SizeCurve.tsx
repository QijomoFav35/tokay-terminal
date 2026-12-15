"use client";
import { useEffect, useRef, useState } from "react";
import { compareSizes, sampleSizes, type CheckInput, type CheckResult, type RouteQuote } from "@tokay/research/trade-check";

export function SizeCurve({ input, check, onSelect }: {
  input: CheckInput; check: CheckResult; onSelect: (size: number) => void;
}) {
  const [quotes, setQuotes] = useState<RouteQuote[] | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const { sizeUsd, now, view } = input;
  const limits = check.numbers?.limits;
  const sizes = sampleSizes(sizeUsd);
  if (!limits || !view.reference || !view.researchAsOf || now - view.reference.time > 600
    || now - view.researchAsOf > 1800 || !input.quote || now - input.quote.fetchedAt >= 30) return null;

  async function compare() {
    if (busy) return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    setBusy(true);
    setQuotes(null);
    const results: RouteQuote[] = [];
    try {
      for (const size of sizes.slice(0, -1)) {
        if (ctrl.signal.aborted) return;
        try {
          const r = await fetch(`/api/v1/desk/${encodeURIComponent(view.symbol)}/quote?size=${size}`, { signal: ctrl.signal, cache: "no-store" });
          if (r.ok) results.push(await r.json());
        } catch { /* Missing samples remain visible as unavailable. */ }
      }
      if (!ctrl.signal.aborted) setQuotes(results);
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }

  const curve = quotes && compareSizes(input, [...quotes, input.quote]);
  const price = Math.floor(limits.entryCeiling * 10000) / 10000;
  const room = Math.floor(limits.remainingBps * 10) / 10;
  return <section className="size-curve" aria-label="Execution limits">
    <div className="detail"><span>Maximum entry</span><b>${price.toFixed(4)}</b></div>
    <div className="detail"><span>{room < 0 ? "Above ceiling" : "Cost room"}</span><b>{Math.abs(room).toFixed(1)} bps</b></div>
    <p className="note">{limits.binding} sets the ceiling at this quantity and modeled exit cost. 100 bps = 1%. Other checks still apply.</p>
    {sizes.length > 1 && <button type="button" className="secondary" disabled={busy} onClick={compare}>
      {busy ? "Checking routesâ€¦" : curve ? "Refresh comparison" : "Compare smaller sizes"}
    </button>}
    {curve && <div aria-live="polite">
      <table><caption>Route quotes Â· modeled exits</caption>
        <thead><tr><th>USDC</th><th>Loss</th><th>Net R</th><th>Check</th></tr></thead>
        <tbody>{curve.rows.map(({size, fits, result, quotedAt}) => {
          const n = result.numbers;
          return <tr key={size}>
            <th scope="row">{size}<span className="size-bar" style={{width: (100 * size / sizeUsd) + "%"}} /></th>
            <td>{n ? "$" + n.lossAtStop.toFixed(2) : "â€”"}</td>
            <td>{n ? n.target.netRR.toFixed(2) : "â€”"}</td>
            <td>{!quotedAt ? "No quote" : fits ? "Fits" : result.state === "fits_budget" ? "Outside band" : result.state}</td>
          </tr>;
        })}</tbody>
      </table>
      <p className="note">{curve.largest ? "Largest passing sample: " + curve.largest + " USDC." : "No passing sample."} Quotes expire after 30 seconds. Untested sizes are unknown.</p>
      {curve.resize && curve.largest && <button type="button" className="primary" onClick={() => onSelect(curve.largest!)}>
        Resize to {curve.largest} USDC &amp; requote
      </button>}
    </div>}
  </section>;
}
