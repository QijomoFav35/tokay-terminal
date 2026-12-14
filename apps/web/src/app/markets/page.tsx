import Link from "next/link";
import { getAllResearch } from "@/lib/research";
import { marketLogos } from "@/lib/logos";
import { TokenIcon } from "@/components/TokenIcon";
import { loadArena } from "@/lib/arena";
import { DecisionChip } from "@/components/DecisionChip";
import { Ticket } from "@/components/Ticket";
import { pct } from "@/lib/format";
import { stateNow } from "@/lib/research";

export const dynamic = "force-dynamic";

const fmt = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));

export default async function Terminal() {
  const [research, view, logos] = await Promise.all([getAllResearch().catch(() => []), loadArena().catch(() => null), marketLogos()]);
  const desk = view?.agents.find((a) => a.provider === "research");
  const sealedOpen = desk?.calls.filter((c) => c.status === 0) ?? [];
  // One shared state for every count: conditional or warned setups are Wait, never "actionable".
  const states = research.map((r) => stateNow(r).state);
  const ready = states.filter((s) => s === "ready").length;
  const waiting = states.filter((s) => s === "wait").length;
  const skipped = states.filter((s) => s === "skip" || s === "unavailable").length;
  const asOf = research.length ? Math.max(...research.map((r) => r.as_of_unix)) : null;

  return (
    <div className="space-y-12">
      <Link href="/desk" className="tk-cta" aria-label="Open the trade desk: check a trade at your size and loss budget">
        <span className="tk-cta-text">
          <b>Trade desk</b>
          <span>Check any market at your size and loss budget, with live route costs and the reason for every verdict.</span>
        </span>
        <span className="tk-cta-go">Open the desk →</span>
      </Link>
      <section className="grid gap-8 md:grid-cols-[1.3fr_1fr] md:items-end">
        <div>
          <h1 className="font-display text-5xl font-black leading-[0.95] md:text-6xl">Research that&apos;s sealed before the market moves.</h1>
          <p className="mt-4 max-w-2xl text-lg text-[var(--muted)]">
            For each tokenized stock and major coin: what&apos;s happening, whether there&apos;s a trade, and where the entry, stop and targets are.
            Every number is computed from <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a> data. Every setup the desk
            publishes is sealed on Solana, so its record is provable, losses included.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/setups" className="btn">Today&apos;s setups</Link>
            <Link href="/enter" className="btn">API for agents</Link>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3 rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-5 text-sm tabular-nums">
          <div><div className="font-display text-3xl font-black">{ready}</div><div className="text-[var(--muted)]">ready</div></div>
          <div><div className="font-display text-3xl font-black">{waiting}</div><div className="text-[var(--muted)]">wait</div></div>
          <div><div className="font-display text-3xl font-black">{skipped}</div><div className="text-[var(--muted)]">skip or unavailable</div></div>
          <div className="col-span-3 border-t-[1.5px] border-dashed border-[var(--line)] pt-3 text-[var(--muted)]">
            {sealedOpen.length} setups sealed on-chain and open · {desk ? `${desk.settled} settled` : "desk starting"}
            {desk && desk.settled > 0 && <> · avg {pct(desk.avgReturnBps)}</>}
          </div>
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-3xl font-black">Markets</h2>
          <span className="text-xs text-[var(--muted)]">
            {asOf ? `Research as of ${new Date(asOf * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })} ET · refreshed every 30 min` : "Research is starting"} · Price data by <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a>
          </span>
        </div>
        <div className="overflow-x-auto rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8]">
          <table className="w-full text-sm rtable rt-markets">
            <thead className="border-b-[1.5px] border-[var(--ink)] text-left text-xs uppercase tracking-wider text-[var(--muted)]">
              <tr>
                <th className="px-4 py-3">Market</th><th className="px-4 py-3 text-right">Price</th><th className="px-4 py-3 text-right">24h</th>
                <th className="px-4 py-3">Daily</th><th className="px-4 py-3 text-right">RSI</th><th className="px-4 py-3 text-right">ATR</th>
                <th className="px-4 py-3">Decision</th><th className="px-4 py-3">Entry · Stop · Target</th><th className="px-4 py-3 text-right">Nearest target R</th><th className="px-4 py-3">Desk</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {research.length === 0 && <tr><td colSpan={10} className="px-4 py-6 text-[var(--muted)]">Research is loading from CoinGecko. Refresh in a minute.</td></tr>}
              {research.map((r) => {
                const s = r.setup;
                const t1 = s ? s.targets[0] : null; // the nearest published target; a further one never stands in for it
                return (
                  <tr key={r.symbol} className="border-b border-[var(--line)] last:border-0 hover:bg-[var(--paper)]">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <TokenIcon symbol={r.symbol} src={logos[r.symbol]} size={28} />
                        <div>
                          <Link href={`/research/${r.symbol}`} className="font-semibold hover:underline">{r.symbol}</Link>
                          <div className="text-xs text-[var(--muted)]">{r.name}{r.kind === "stock" ? " · tokenized" : ""}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">${fmt(r.reference_price)}</td>
                    <td className={`px-4 py-3 text-right font-mono ${r.analysis.change24hPct === null ? "" : r.analysis.change24hPct >= 0 ? "text-[var(--long)]" : "text-[var(--short)]"}`}>
                      {r.analysis.change24hPct === null ? "—" : `${r.analysis.change24hPct > 0 ? "+" : ""}${r.analysis.change24hPct.toFixed(2)}%`}
                    </td>
                    <td className="px-4 py-3">{r.analysis.daily.trend}</td>
                    <td className="px-4 py-3 text-right font-mono">{Number.isFinite(r.analysis.daily.rsi14) ? r.analysis.daily.rsi14 : "—"}</td>
                    <td className="px-4 py-3 text-right font-mono">{Number.isFinite(r.analysis.daily.atrPct) ? `${r.analysis.daily.atrPct}%` : "—"}</td>
                    <td className="px-4 py-3"><Link href={`/research/${r.symbol}`}><DecisionChip r={r} /></Link></td>
                    <td className="px-4 py-3 font-mono text-xs">{s ? `${fmt(s.entry_low)}–${fmt(s.entry_high)} · ${fmt(s.stop_loss)} · ${fmt(s.targets[0].price)}` : <span className="text-[var(--muted)]">—</span>}</td>
                    <td className="px-4 py-3 text-right font-mono">{t1 ? `${t1.label ?? "T1"} ${t1.netRR}R` : "—"}</td>
                    <td className="px-4 py-3">{r.decision.includes("short") ? (
                      <Link href={`/research/${r.symbol}`} className="whitespace-nowrap font-semibold text-[var(--muted)] hover:underline" title="Short setups cannot be bought on spot">Research →</Link>
                    ) : (
                      <Link href={`/desk?symbol=${r.symbol}`} className="whitespace-nowrap font-semibold text-[var(--long)] hover:underline">Check my size →</Link>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-[var(--muted)]">
          Swing setups: daily context, hourly structure, 3-day expiry. R is net reward over net risk at the entry midpoint after 0.2% assumed costs, gated exactly and shown truncated.
          The trade desk replaces the assumed costs with live route quotes at your size.
          Research, not investment advice.
        </p>
      </section>

      {desk && sealedOpen.length > 0 && (
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-display text-3xl font-black">Sealed and open</h2>
            <Link href={`/agent/${desk.agentId}`} className="text-sm underline">Desk record</Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {sealedOpen.slice(0, 8).map((c) => <Ticket key={c.address} c={c} a={desk} />)}
          </div>
        </section>
      )}

      <section className="grid gap-6 md:grid-cols-3">
        {[
          ["Grounded", "Indicators, levels and reward/risk are computed in code from CoinGecko candles. No model invents a number."],
          ["Checked", "The engine's rules check rejects stale data, levels in the wrong order, contradictions and setups below 1.5R."],
          ["Sealed", "Each Ready setup is committed on Solana with a hash of the full research, stored and read back first, before the outcome. Nobody can edit it."],
        ].map(([h, b]) => (
          <div key={h} className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-5">
            <div className="font-display text-2xl font-black">{h}</div>
            <p className="mt-2 text-sm text-[var(--muted)]">{b}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
