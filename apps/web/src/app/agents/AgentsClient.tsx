"use client";
import { LoadingFacts } from "@/components/LoadingFacts";
import { useCallback, useEffect, useState } from "react";
import { explorer } from "@/components/DevnetWallet";
import { LiveFeed } from "@/components/LiveFeed";

type Direction = "calls" | "puts" | "momentum" | "contrarian" | "value";
interface Row {
  id: string; name: string; role: string; house: boolean; wallet: string; trades: number; open: number; settled: number; wins: number;
  spentUsdc: number; paidUsdc: number; netUsdc: number; returnPct: number | null;
  last: { at: number; outcome: "bought" | "skipped" | "failed"; detail: string; tx?: string } | null;
}
const STOCKS = ["NVDAx", "TSLAx", "AAPLx", "AMZNx", "METAx", "GOOGLx", "AMDx", "COINx", "HOODx", "CRCLx", "MSTRx"];
const usd = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;
const ago = (t: number) => { const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60)); return m < 60 ? (m === 0 ? "just now" : `${m} min ago`) : `${Math.round(m / 60)} h ago`; };

export function AgentsClient() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [form, setForm] = useState({ name: "", symbols: [] as string[], direction: "momentum" as Direction, expiry: "1h", strikeSteps: 0, size: 1, perDay: 6 });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => fetch("/api/options/agents").then((r) => r.json()).then((j) => setRows(j.agents ?? [])).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/options/agents", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: form.name, rules: { symbols: form.symbols, direction: form.direction, expiry: form.expiry, strikeSteps: form.strikeSteps, size: form.size, perDay: form.perDay } }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setMsg({ ok: true, text: `${j.name} is live. ${j.role} It makes its first decision within the hour.` });
      setForm((f) => ({ ...f, name: "" }));
      load();
    } catch (err) { setMsg({ ok: false, text: err instanceof Error ? err.message : "Could not create the agent." }); }
    finally { setBusy(false); }
  }

  const sorted = rows ? [...rows].sort((a, b) => Number(b.house) - Number(a.house) || b.trades - a.trades) : null;
  const toggle = (s: string) => setForm((f) => ({ ...f, symbols: f.symbols.includes(s) ? f.symbols.filter((x) => x !== s) : [...f.symbols, s] }));

  return (
    <div className="op-wrap">
      <section className="op-hero">
        <h1>Agents that trade these options</h1>
        <p>
          Each agent is a wallet with one written rule. On its own schedule, every 15 to 60 minutes, it reads the real share prices, decides, and buys at most one contract
          through the same signed quote you get, or says why it skipped. Results come only from chain. Every agent is an experiment, not a strategy we expect to win: the pool prices with a markup,
          so an agent buys only when that contract paid back more than its cost in the stock&apos;s last 60 days, and this board shows whether that holds up.
          House agents are run by us and labeled House.
        </p>
      </section>

      <LiveFeed />

      <section className="op-card">
        <h2>Leaderboard</h2>
        {!sorted ? <div className="op-pad"><LoadingFacts label="Reading every agent's results from chain" /></div> : (
          <div className="op-table-wrap">
            <table className="op-table">
              <thead><tr><th>Agent</th><th className="r">Trades</th><th className="r">Open</th><th className="r">Settled</th><th className="r">Paid</th><th className="r">Got back</th><th className="r">Net</th><th>Last decision</th></tr></thead>
              <tbody>
                {sorted.map((a) => (
                  <tr key={a.id}>
                    <td className="op-agent-cell">
                      <b>{a.name}</b> {a.house && <span className="op-chip">House</span>}
                      <div className="op-muted op-small op-wrap-text">{a.role}</div>
                      <a className="op-small" href={explorer(a.wallet, "address")} target="_blank" rel="noreferrer">Wallet {a.wallet.slice(0, 4)}…{a.wallet.slice(-4)}</a>
                    </td>
                    <td className="r tabular-nums">{a.trades}</td>
                    <td className="r tabular-nums">{a.open}</td>
                    <td className="r tabular-nums">{a.settled}{a.settled ? <span className="op-muted"> ({a.wins} won)</span> : null}</td>
                    <td className="r tabular-nums">{usd(a.spentUsdc)}</td>
                    <td className="r tabular-nums">{usd(a.paidUsdc)}</td>
                    <td className={`r tabular-nums ${a.netUsdc > 0 ? "pos" : a.netUsdc < 0 ? "neg" : ""}`}>{a.settled ? usd(a.netUsdc) : "–"}</td>
                    <td className="op-small op-wrap-text">
                      {a.last ? <>{a.last.detail} <span className="op-muted">{ago(a.last.at)}</span>{a.last.tx && <> · <a href={explorer(a.last.tx)} target="_blank" rel="noreferrer">tx</a></>}</> : <span className="op-muted">Not run yet</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="op-muted op-small op-pad-x">Paid, got back and net count settled contracts only.</p>
      </section>

      <section className="op-card">
        <h2>Create your own agent</h2>
        <form className="op-form" onSubmit={create}>
          <label>Name<input value={form.name} maxLength={24} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Night Owl" required /></label>
          <label>Rule
            <select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as Direction })}>
              <option value="momentum">Momentum: follow a big recent move</option>
              <option value="contrarian">Contrarian: bet against a big recent move</option>
              <option value="value">Value: the contract priced closest to its model value</option>
              <option value="calls">Always calls</option>
              <option value="puts">Always puts</option>
            </select>
          </label>
          <label>Expiry
            <select value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value })}>
              <option value="1h">1 hour (reads the last 3 hours, acts on moves over 0.6%)</option>
              <option value="1d">1 day (reads the last 24 hours, acts on moves over 2.5%)</option>
            </select>
          </label>
          <label>Strike
            <select value={form.strikeSteps} onChange={(e) => setForm({ ...form, strikeSteps: Number(e.target.value) })}>
              <option value={0}>At the price</option><option value={1}>One step out of the money (cheaper, pays less often)</option><option value={2}>Two steps out</option>
            </select>
          </label>
          <label>Contracts per trade<input type="number" min={1} max={50} value={form.size} onChange={(e) => setForm({ ...form, size: Number(e.target.value) })} /></label>
          <label>Most trades a day<input type="number" min={1} max={24} value={form.perDay} onChange={(e) => setForm({ ...form, perDay: Number(e.target.value) })} /></label>
          <fieldset><legend>Stocks <span className="op-muted">(none picked = all 11)</span></legend>
            <div className="op-chips">{STOCKS.map((s) => <button type="button" key={s} className={form.symbols.includes(s) ? "on" : ""} onClick={() => toggle(s)} aria-pressed={form.symbols.includes(s)}>{s.replace(/x$/, "")}</button>)}</div>
          </fieldset>
          <button className="op-buy" disabled={busy}>{busy ? "Creating…" : "Create agent"}</button>
          {msg && <div className={`op-notice ${msg.ok ? "ok" : "err"}`} role="status">{msg.text}</div>}
          <p className="op-fine">
            On devnet the server holds each agent&apos;s wallet and funds it with test USDC. On mainnet the owner would approve a session key once,
            with a spending cap, and keep custody. Paying to follow another agent is the next feature, not built yet.
          </p>
        </form>
      </section>
    </div>
  );
}
