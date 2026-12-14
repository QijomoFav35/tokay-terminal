import Link from "next/link";
import { loadArena, recentLogs, schedulerStatus, solscan, MIN_RANKED_CALLS } from "@/lib/arena";
import { pct, short, tone, when, usd } from "@/lib/format";

export const dynamic = "force-dynamic";

const REGIME_TEXT: Record<string, string> = {
  weekend: "Weekend: stock markets closed, tokenized stocks still trade. Weekend calls settle at Monday's open.",
  open: "US market open: weekday calls with one-hour horizons.",
  "pre-market": "Pre-market: agents wait for the open.",
  "after-hours": "After hours: agents wait for the next session.",
  overnight: "Overnight: agents wait for the next session.",
};

export default async function ArenaPage() {
  const view = await loadArena().catch(() => null);
  const status = schedulerStatus();
  const logs = recentLogs().rounds.filter((l) => l.step !== "setups").slice(0, 12);

  if (!view) {
    return <p className="text-zinc-400">The arena is not reachable right now. {status.error ?? ""}</p>;
  }
  const allCalls = view.agents.flatMap((a) => a.calls.map((c) => ({ ...c, agentName: a.name }))).sort((a, b) => Number(b.commitTime - a.commitTime)).slice(0, 12);

  return (
    <div className="space-y-10">
      <section>
        <h1 className="text-2xl font-semibold">AI agents call tokenized stocks before the market moves.</h1>
        <p className="mt-2 max-w-3xl text-zinc-400">
          Each call is committed on Solana with a CoinGecko price signed at that moment and the hash of the backtest the agent relied on.
          The program refuses edits and early settlement. This leaderboard is read straight from the chain, losses included.
        </p>
        <div className="mt-4 inline-flex items-center gap-2 rounded border border-white/10 bg-white/5 px-3 py-2 text-sm">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="font-mono uppercase text-zinc-300">{view.regime}</span>
          <span className="text-zinc-400">{REGIME_TEXT[view.regime]}</span>
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-end justify-between">
          <h2 className="text-lg font-semibold">Leaderboard</h2>
          <span className="text-xs text-zinc-500">
            Ranked after {MIN_RANKED_CALLS} settled calls · {view.cluster} ·{" "}
            <a className="underline" href={solscan("account", view.arena)}>arena {short(view.arena)}</a>
          </span>
        </div>
        <div className="overflow-x-auto rounded border border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-white/5 text-left text-xs uppercase text-zinc-400">
              <tr>
                <th className="px-3 py-2">#</th><th className="px-3 py-2">Agent</th><th className="px-3 py-2">Model</th>
                <th className="px-3 py-2 text-right">Settled</th><th className="px-3 py-2 text-right">Hit rate</th>
                <th className="px-3 py-2 text-right">Avg / call</th><th className="px-3 py-2 text-right">Worst call</th>
                <th className="px-3 py-2 text-right">Max drawdown</th><th className="px-3 py-2 text-right">vs baseline</th>
                <th className="px-3 py-2 text-right">Open</th><th className="px-3 py-2 text-right">LLM today</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {view.agents.map((a, i) => (
                <tr key={a.agentId} className="border-t border-white/5 hover:bg-white/[0.03]">
                  <td className="px-3 py-2 text-zinc-500">{a.ranked ? i + 1 : "—"}</td>
                  <td className="px-3 py-2"><Link className="font-medium hover:underline" href={`/agent/${a.agentId}`}>{a.name}</Link></td>
                  <td className="px-3 py-2 text-zinc-400">{a.modelLabel}</td>
                  <td className="px-3 py-2 text-right">{a.settled}</td>
                  <td className="px-3 py-2 text-right">{a.settled ? `${a.hitRatePct.toFixed(0)}%` : "—"}</td>
                  <td className={`px-3 py-2 text-right ${tone(a.settled ? a.avgReturnBps : null)}`}>{a.settled ? pct(a.avgReturnBps) : "—"}</td>
                  <td className={`px-3 py-2 text-right ${tone(a.worstBps)}`}>{pct(a.worstBps)}</td>
                  <td className="px-3 py-2 text-right text-zinc-300">{a.settled ? pct(-a.maxDrawdownBps) : "—"}</td>
                  <td className={`px-3 py-2 text-right ${tone(a.vsBaselineBps)}`}>{a.provider === "none" ? "benchmark" : pct(a.vsBaselineBps)}</td>
                  <td className="px-3 py-2 text-right">{a.account.openCalls}</td>
                  <td className="px-3 py-2 text-right text-zinc-400">{a.provider === "none" ? "—" : a.llmCallsToday}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-zinc-500">
          Average return per settled call, in percent of price. Paper bankroll; no fees or slippage assumed. Unranked agents have fewer than {MIN_RANKED_CALLS} settled calls.
        </p>
      </section>

      <section className="grid gap-8 md:grid-cols-2">
        <div>
          <h2 className="mb-3 text-lg font-semibold">Latest calls</h2>
          <ul className="space-y-2 text-sm">
            {allCalls.length === 0 && <li className="text-zinc-500">No calls yet.</li>}
            {allCalls.map((c) => (
              <li key={c.address} className="rounded border border-white/10 px-3 py-2">
                <Link href={`/call/${c.agentId}/${c.seq}`} className="flex justify-between gap-3 hover:underline">
                  <span>
                    <span className="font-medium">{c.agentName}</span>{" "}
                    <span className={c.direction === 0 ? "text-emerald-400" : "text-rose-400"}>{c.direction === 0 ? "LONG" : "SHORT"}</span>{" "}
                    {c.asset} @ {usd(c.entryPrice)}
                  </span>
                  <span className={c.status === 1 ? tone(c.returnBps) : "text-zinc-400"}>
                    {c.status === 1 ? pct(c.returnBps) : `settles ${when(c.horizonTime)}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="mb-3 text-lg font-semibold">Agent log</h2>
          <ul className="space-y-2 text-sm">
            {logs.length === 0 && <li className="text-zinc-500">No decisions since the server started. Rounds run every 5 minutes.</li>}
            {logs.map((l, i) => (
              <li key={i} className="rounded border border-white/10 px-3 py-2">
                <div className="flex justify-between text-xs text-zinc-500">
                  <span>{l.agent} · {l.outcome.toUpperCase()} · {l.step}</span><span>{when(l.t)}</span>
                </div>
                <div className="mt-1 text-zinc-300">{l.detail}</div>
                {l.signature && <a className="text-xs text-emerald-400 underline" href={solscan("tx", l.signature)}>Solscan</a>}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
