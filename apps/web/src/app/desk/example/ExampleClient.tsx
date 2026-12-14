"use client";
import { useState } from "react";
import Link from "next/link";
import { EXAMPLE, sizingExample } from "@tokay/research/sizing-example";

const usd = (v: number, dp = 2) => `$${v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
const OUTCOME: Record<string, { title: string; text: string }> = {
  example_fits: { title: "In this example: fits the budget", text: "The loss at the stop fits the budget and T1 pays at least 1.5R after the assumed costs." },
  example_over_budget: { title: "In this example: over budget", text: "The loss at the stop is larger than the budget. A smaller size would fit." },
  example_low_reward: { title: "In this example: reward too small", text: "T1 pays less than 1.5R after the assumed costs. T2 pays more, but a further target never qualifies a nearer one." },
  example_over_budget_and_low_reward: { title: "In this example: over budget, and reward too small", text: "Both checks fail: the loss at the stop is over budget, and T1 pays less than 1.5R after the assumed costs." },
  example_invalid: { title: "Check your input", text: "Size and budget must be positive numbers." },
};

/**
 * Educational example only. Fixed, invented inputs; the same sizing function
 * the live desk uses. Nothing here is live, quoted, sealed, scored or ranked.
 */
export function ExampleClient() {
  const [sizeText, setSizeText] = useState("500");
  const [budgetText, setBudgetText] = useState("100");
  const size = Number(sizeText), budget = Number(budgetText);
  const r = sizingExample(size, budget);
  const o = OUTCOME[r.outcome];
  const ok = r.outcome !== "example_invalid";

  return (
    <div className="tk-desk">
      <div className="edu-banner" role="note">
        <b>EDUCATIONAL EXAMPLE</b>
        Fixed, invented inputs. Not a quote, not live, not a market, not a result. Excluded from every live verdict, proof, statistic and ranking.
      </div>
      <div className="edu-grid">
        <section className="panel pad">
          <h2>How the desk sizes a trade</h2>
          <p style={{ marginTop: 8 }}>
            When every live market is blocked (a session warning, an uncertain price unit, a stale price), the desk shows no numbers. This page shows the arithmetic it would run, on round numbers you can check by hand. The function is the same one the live Trade check calls.
          </p>
          <h3 style={{ marginTop: 18 }}>The fixed inputs</h3>
          <div className="facts">
            <div><small>Reference price</small><b>{usd(EXAMPLE.referencePrice)}</b></div>
            <div><small>Stop</small><b className="neg">{usd(EXAMPLE.stop)}</b></div>
            <div><small>Targets</small><b className="pos">{EXAMPLE.targets.map((t) => `${t.label} ${t.price}`).join(" · ")}</b></div>
          </div>
          <p style={{ marginTop: 10, fontSize: 12 }}>
            Costs are a stated assumption, {EXAMPLE.entryCostPct}% to enter and {EXAMPLE.exitCostPct}% to exit, the same at every size. On the live desk they come from real route quotes, which usually grow with size.
          </p>
          <h3 style={{ marginTop: 18 }}>The arithmetic</h3>
          <div className="formula">
            buy price = {EXAMPLE.referencePrice} × (1 + {EXAMPLE.entryCostPct}%) = {r.buyPrice.toFixed(4)}<br />
            quantity = size ÷ buy price = {ok ? `${size} ÷ ${r.buyPrice.toFixed(4)} = ${r.quantity.toFixed(6)}` : "—"}<br />
            exit value at P = quantity × P × (1 − {EXAMPLE.exitCostPct}%)<br />
            loss at stop = size − exit value at {EXAMPLE.stop}{ok ? ` = ${usd(r.lossAtStop, 4)}` : ""}<br />
            gain at T1 = exit value at {EXAMPLE.targets[0].price} − size{ok ? ` = ${usd(r.target.gain, 4)}` : ""}<br />
            net R = gain ÷ loss{ok ? ` = ${(r.target.gain / r.lossAtStop).toFixed(5)}` : ""}, shown truncated as {ok ? r.target.netRR.toFixed(2) : "—"}
          </div>
          <p style={{ marginTop: 10, fontSize: 12 }}>
            The checks are exact. The loss must not exceed the budget even by a fraction of a cent, and T1 must pay at least {EXAMPLE.minRR}R; {ok ? (r.target.gain / r.lossAtStop).toFixed(5) : "1.49917"} fails, because a ratio is never rounded up to pass.
          </p>
        </section>

        <aside className="panel pad edu" aria-label="Example sizing">
          <div className="between">
            <h2>Try a size</h2>
            <span className="tag amber">Example</span>
          </div>
          <label htmlFor="ex-size">Order size</label>
          <div className={`field ${size > 0 ? "" : "bad"}`}>
            $<input id="ex-size" inputMode="decimal" type="number" min="1" step="any" value={sizeText} onChange={(e) => setSizeText(e.target.value)} aria-invalid={!(size > 0)} />
          </div>
          <div className="presets" role="group" aria-label="Size presets">
            {[100, 500, 2500, 10000].map((v) => (
              <button key={v} className={size === v ? "sel" : ""} aria-pressed={size === v} onClick={() => setSizeText(String(v))}>{usd(v, 0)}</button>
            ))}
          </div>
          <label htmlFor="ex-budget">Loss budget</label>
          <div className={`field ${budget > 0 ? "" : "bad"}`}>
            $<input id="ex-budget" inputMode="decimal" type="number" min="1" step="any" value={budgetText} onChange={(e) => setBudgetText(e.target.value)} aria-invalid={!(budget > 0)} />
          </div>
          <hr />
          <div className="detail"><span>Buy price<i>assumed cost</i></span><b>{usd(r.buyPrice, 4)}</b></div>
          <div className="detail"><span>Quantity</span><b>{ok ? r.quantity.toFixed(6) : "—"}</b></div>
          <div className="detail"><span>Loss at stop</span><b className="neg">{ok ? `−${usd(r.lossAtStop)}` : "—"}</b></div>
          <div className="detail"><span>Gain at T1</span><b className="pos">{ok ? `+${usd(r.target.gain)}` : "—"}</b></div>
          <div className="detail"><span>Net reward / risk (T1)</span><b>{ok ? `${r.target.netRR.toFixed(2)}×` : "—"}</b></div>
          <div className="detail"><span>Largest size within budget</span><b>{ok && r.maxSizeWithinBudget ? usd(r.maxSizeWithinBudget, 0) : "—"}</b></div>
          <div className="check unavailable" role="status" aria-live="polite">
            <h3>{o.title}</h3>
            <p className="reason">{o.text}</p>
          </div>
          <Link className="primary" href="/desk">Back to the live trade desk</Link>
          <p className="note">Not a quote, not live, not a result. Not investment advice.</p>
        </aside>
      </div>
    </div>
  );
}
