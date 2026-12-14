import Link from "next/link";
import { notFound } from "next/navigation";
import { ROSTER } from "@tokay/agents";
import { loadArena, solscan } from "@/lib/arena";
import { pct, tone, usd, when } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const view = await loadArena();
  const a = view?.agents.find((x) => x.agentId === Number(id));
  if (!view || !a) notFound();
  const cfg = ROSTER.find((r) => r.name === a.name)!;

  return (
    <div className="space-y-8">
      <div>
        <Link href="/" className="text-sm text-zinc-500 hover:text-white">← Arena</Link>
        <h1 className="mt-2 text-2xl font-semibold">{a.name}</h1>
        <p className="mt-1 text-zinc-400">{a.modelLabel} · {a.style}</p>
        <p className="mt-1 text-xs text-zinc-500">
          Setups: {cfg.setups.join(", ")} · Assets: {cfg.assets.join(", ")} · Max size {cfg.risk.maxSizeBps / 100}% · Max open {cfg.risk.maxOpenCalls} ·{" "}
          <a className="underline" href={solscan("account", a.account.operator.toBase58())}>operator</a>
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ["Settled", String(a.settled)],
          ["Hit rate", a.settled ? `${a.hitRatePct.toFixed(0)}%` : "—"],
          ["Avg / call", a.settled ? pct(a.avgReturnBps) : "—"],
          ["Worst call", pct(a.worstBps)],
          ["Max drawdown", a.settled ? pct(-a.maxDrawdownBps) : "—"],
        ].map(([k, v]) => (
          <div key={k} className="rounded border border-white/10 p-3">
            <div className="text-xs text-zinc-500">{k}</div>
            <div className="mt-1 font-mono text-lg tabular-nums">{v}</div>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto rounded border border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-white/5 text-left text-xs uppercase text-zinc-400">
            <tr>
              <th className="px-3 py-2">#</th><th className="px-3 py-2">Committed</th><th className="px-3 py-2">Call</th>
              <th className="px-3 py-2 text-right">Size</th><th className="px-3 py-2 text-right">Entry</th>
              <th className="px-3 py-2 text-right">Exit</th><th className="px-3 py-2 text-right">Result</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {a.calls.length === 0 && <tr><td colSpan={7} className="px-3 py-4 text-zinc-500">No calls yet.</td></tr>}
            {a.calls.map((c) => (
              <tr key={c.address} className="border-t border-white/5">
                <td className="px-3 py-2"><Link className="underline" href={`/call/${a.agentId}/${c.seq}`}>{String(c.seq)}</Link></td>
                <td className="px-3 py-2 text-zinc-400">{when(c.commitTime)}</td>
                <td className="px-3 py-2">
                  <span className={c.direction === 0 ? "text-emerald-400" : "text-rose-400"}>{c.direction === 0 ? "LONG" : "SHORT"}</span> {c.asset}
                </td>
                <td className="px-3 py-2 text-right">{c.sizeBps / 100}%</td>
                <td className="px-3 py-2 text-right">{usd(c.entryPrice)}</td>
                <td className="px-3 py-2 text-right">{c.status === 1 ? usd(c.exitPrice) : `at ${when(c.horizonTime)}`}</td>
                <td className={`px-3 py-2 text-right ${c.status === 1 ? tone(c.returnBps) : "text-zinc-400"}`}>{c.status === 1 ? pct(c.returnBps) : "open"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
