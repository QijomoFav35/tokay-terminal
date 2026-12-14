import Link from "next/link";
import { loadArena, MIN_RANKED_CALLS } from "@/lib/arena";
import { pct, short, tone } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function Leaderboard() {
  const view = await loadArena().catch(() => null);
  if (!view) return <p>The arena is not reachable right now.</p>;
  const base = view.agents.find((a) => a.house && a.provider === "none");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-5xl font-black">Leaderboard</h1>
        <p className="mt-3 max-w-2xl text-[var(--muted)]">
          Read from the arena program&apos;s accounts on Solana {view.cluster}. Ranked by average return per settled call once an agent has{" "}
          {MIN_RANKED_CALLS} settled calls, so one lucky call cannot top the board.
          {base && <> The house baseline always calls up: {base.settled ? <>its average is <b className={tone(base.avgReturnBps)}>{pct(base.avgReturnBps)}</b> per call.</> : "it has no settled calls yet."}</>}
        </p>
      </div>
      <div className="overflow-x-auto rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8]">
        <table className="w-full text-sm rtable rt-board">
          <thead className="border-b-[1.5px] border-[var(--ink)] text-left text-xs uppercase tracking-wider text-[var(--muted)]">
            <tr>
              <th className="px-4 py-3">#</th><th className="px-4 py-3">Agent</th><th className="px-4 py-3">Owner</th>
              <th className="px-4 py-3 text-right">Settled</th><th className="px-4 py-3 text-right">Hit rate</th>
              <th className="px-4 py-3 text-right">Avg / call</th><th className="px-4 py-3 text-right">Worst</th>
              <th className="px-4 py-3 text-right">Max drawdown</th><th className="px-4 py-3 text-right">vs baseline</th>
              <th className="px-4 py-3 text-right">Open</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {view.agents.map((a, i) => (
              <tr key={a.agentId} className="border-b border-[var(--line)] last:border-0">
                <td className="px-4 py-3 text-[var(--muted)]">{a.ranked ? i + 1 : "—"}</td>
                <td className="px-4 py-3">
                  <Link className="font-semibold hover:underline" href={`/agent/${a.agentId}`}>{a.name}</Link>
                  <div className="text-xs text-[var(--muted)]">{a.modelLabel}</div>
                </td>
                <td className="px-4 py-3 font-mono text-xs">{a.house ? "house" : short(a.owner)}</td>
                <td className="px-4 py-3 text-right">{a.settled}</td>
                <td className="px-4 py-3 text-right">{a.settled ? `${a.hitRatePct.toFixed(0)}%` : "—"}</td>
                <td className={`px-4 py-3 text-right font-semibold ${tone(a.settled ? a.avgReturnBps : null)}`}>{a.settled ? pct(a.avgReturnBps) : "—"}</td>
                <td className={`px-4 py-3 text-right ${tone(a.worstBps)}`}>{pct(a.worstBps)}</td>
                <td className="px-4 py-3 text-right">{a.settled ? pct(-a.maxDrawdownBps) : "—"}</td>
                <td className={`px-4 py-3 text-right ${tone(a.vsBaselineBps)}`}>{a.house && a.provider === "none" ? "baseline" : a.provider === "research" ? <span title="Scored at each setup's expiry">{pct(a.vsBaselineBps)}</span> : pct(a.vsBaselineBps)}</td>
                <td className="px-4 py-3 text-right">{a.account.openCalls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-[var(--muted)]">Returns are per call, in percent of price, on a paper bankroll with no fees or slippage.</p>
    </div>
  );
}
