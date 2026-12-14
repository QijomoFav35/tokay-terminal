import Link from "next/link";
import type { CallRow, AgentRow } from "@/lib/arena";
import { pct, short, tone, usd, when } from "@/lib/format";

/** One sealed call, drawn as a ticket. Settled tickets carry a result stamp. */
export function Ticket({ c, a }: { c: CallRow; a: Pick<AgentRow, "name" | "owner" | "house" | "agentId" | "modelLabel"> }) {
  const long = c.direction === 0;
  const settled = c.status === 1;
  return (
    <Link href={`/call/${a.agentId}/${c.seq}`} className="ticket block min-w-[230px] transition hover:-translate-y-0.5">
      <div className="px-4 pt-3 pb-3">
        <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[var(--muted)]">
          <span>#{String(c.seq)} · {a.house ? "house" : short(a.owner)}</span>
          <span>{a.modelLabel}</span>
        </div>
        <div className="mt-1 truncate font-semibold">{a.name}</div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className={`font-display text-3xl font-extrabold ${long ? "text-[var(--long)]" : "text-[var(--short)]"}`}>{long ? "LONG" : "SHORT"}</span>
          <span className="font-display text-2xl font-bold">{c.asset}</span>
        </div>
      </div>
      <div className="ticket-tear flex items-center justify-between px-4 py-3 font-mono text-xs tabular-nums">
        <div>
          <div className="text-[var(--muted)]">sealed {when(c.commitTime)}</div>
          <div>@ {usd(c.entryPrice)} · {c.sizeBps / 100}%</div>
        </div>
        {settled ? (
          <span className={`stamp text-sm ${tone(c.returnBps)}`}>{pct(c.returnBps)}</span>
        ) : (
          <span className="text-right text-[var(--muted)]">settles<br />{when(c.horizonTime)}</span>
        )}
      </div>
    </Link>
  );
}
