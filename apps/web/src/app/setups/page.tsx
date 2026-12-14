import Link from "next/link";
import { getAllResearch } from "@/lib/research";
import { loadArena } from "@/lib/arena";
import { DecisionChip } from "@/components/DecisionChip";
import { Ticket } from "@/components/Ticket";
import { pct, tone } from "@/lib/format";
import { stateNow } from "@/lib/research";

export const dynamic = "force-dynamic";

const fmt = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
const ORDER: Record<string, number> = { ready: 0, wait: 1, skip: 2, unavailable: 3 };

export default async function Setups() {
  const [research, view] = await Promise.all([getAllResearch().catch(() => []), loadArena().catch(() => null)]);
  const live = research.filter((r) => r.setup).sort((a, b) => ORDER[stateNow(a).state] - ORDER[stateNow(b).state] || b.setup!.targets[0].netRR - a.setup!.targets[0].netRR);
  const desk = view?.agents.find((a) => a.provider === "research");
  const settled = desk?.calls.filter((c) => c.status === 1) ?? [];

  return (
    <div className="space-y-10">
      <div>
        <h1 className="font-display text-5xl font-black">Setups</h1>
        <p className="mt-3 max-w-2xl text-[var(--muted)]">
          Every market where the engine found a trade worth taking, nearest target's reward/risk first. Wait means something must change first: a trigger,
          a confirmation, or a warning such as the US session being shut. Only Ready setups are sealed on Solana by the research desk, and their results land below, wins and losses alike.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {live.length === 0 && <p className="text-[var(--muted)]">No setups qualify right now. That is a valid answer: see each market for the reasons.</p>}
        {live.map((r) => {
          const s = r.setup!;
          return (
            <Link key={r.symbol} href={`/research/${r.symbol}`} className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-5 transition hover:-translate-y-0.5">
              <div className="flex items-center justify-between gap-3">
                <div className="font-display text-3xl font-black">{r.symbol}</div>
                <DecisionChip r={r} />
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-sm tabular-nums">
                <div><div className="font-sans text-xs text-[var(--muted)]">entry</div>{fmt(s.entry_low)}–{fmt(s.entry_high)}</div>
                <div><div className="font-sans text-xs text-[var(--muted)]">stop</div><span className="text-[var(--short)]">{fmt(s.stop_loss)}</span></div>
                <div><div className="font-sans text-xs text-[var(--muted)]">targets</div><span className="text-[var(--long)]">{s.targets.map((t) => `${fmt(t.price)} (${t.netRR}R)`).join(", ")}</span></div>
              </div>
              {stateNow(r).state !== "ready" && (
                <ul className="mt-2 list-disc pl-4 text-xs text-[#8a5200]">{stateNow(r).blockers.map((x) => <li key={x.reason}>{x.reason}</li>)}</ul>
              )}
              <div className="mt-2 text-xs text-[var(--muted)]">Audit: {r.auditor.verdict} · {r.auditor.findings.filter((f) => f.status !== "pass").map((f) => f.check).join(", ") || "all checks passed"}</div>
            </Link>
          );
        })}
      </div>

      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-display text-3xl font-black">Desk record</h2>
          {desk && <Link className="text-sm underline" href={`/agent/${desk.agentId}`}>All sealed setups</Link>}
        </div>
        {desk && desk.settled > 0 ? (
          <p className="mb-4 text-sm">
            {desk.settled} settled · hit rate {desk.hitRatePct.toFixed(0)}% · average <b className={tone(desk.avgReturnBps)}>{pct(desk.avgReturnBps)}</b> per setup at expiry ·
            worst {pct(desk.worstBps)}. Scored on-chain from CoinGecko prices at each setup&apos;s expiry.
          </p>
        ) : (
          <p className="mb-4 text-sm text-[var(--muted)]">Sealed setups settle at their expiry. Results appear here as they land, and stay, losses included.</p>
        )}
        {settled.length > 0 && desk && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{settled.slice(0, 8).map((c) => <Ticket key={c.address} c={c} a={desk} />)}</div>}
      </section>
    </div>
  );
}
