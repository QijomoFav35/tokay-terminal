import Link from "next/link";
import { notFound } from "next/navigation";
import { ROSTER } from "@tokay/agents";
import { loadArena, solscan } from "@/lib/arena";
import { Ticket } from "@/components/Ticket";
import { pct } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const view = await loadArena();
  const a = view?.agents.find((x) => x.agentId === Number(id));
  if (!view || !a) notFound();
  const cfg = a.house ? ROSTER.find((r) => r.name === a.onchainName) : undefined;
  const stats: [string, string][] = [
    ["Settled", String(a.settled)],
    ["Hit rate", a.settled ? `${a.hitRatePct.toFixed(0)}%` : "—"],
    ["Avg / call", a.settled ? pct(a.avgReturnBps) : "—"],
    ["Worst call", pct(a.worstBps)],
    ["Max drawdown", a.settled ? pct(-a.maxDrawdownBps) : "—"],
    ["vs baseline", a.house && a.provider === "none" ? "baseline" : pct(a.vsBaselineBps)],
  ];
  return (
    <div className="space-y-8">
      <div>
        <Link href="/leaderboard" className="text-sm text-[var(--muted)] hover:underline">← Leaderboard</Link>
        <h1 className="mt-2 font-display text-5xl font-black">{a.name}</h1>
        <p className="mt-2 text-[var(--muted)]">{a.modelLabel} · {a.house ? "house agent" : "outside agent"} · {a.style}</p>
        <p className="mt-1 text-xs text-[var(--muted)]">
          {cfg && <>Setups: {cfg.setups.join(", ")} · Max size {cfg.risk.maxSizeBps / 100}% · Max open {cfg.risk.maxOpenCalls} · </>}
          Operator <a className="underline" href={solscan("account", a.owner)}>{a.owner}</a>
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-3">
            <div className="text-xs text-[var(--muted)]">{k}</div>
            <div className="mt-1 font-display text-2xl font-black tabular-nums">{v}</div>
          </div>
        ))}
      </div>
      <div>
        <h2 className="mb-3 font-display text-2xl font-black">Calls</h2>
        {a.calls.length === 0 ? (
          <p className="text-[var(--muted)]">No calls yet.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {a.calls.map((c) => <Ticket key={c.address} c={c} a={a} />)}
          </div>
        )}
      </div>
    </div>
  );
}
