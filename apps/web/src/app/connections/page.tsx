import Link from "next/link";
import { isEvmAddress, type VenuePosition } from "@tokay/venues";
import { hyperliquid } from "@/lib/venues";
import { getResearch } from "@/lib/research";
import { DecisionChip } from "@/components/DecisionChip";

export const dynamic = "force-dynamic";

const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4));

function stance(p: VenuePosition, decision: string | undefined) {
  if (!decision || decision === "unavailable") return { label: "No research", cls: "text-[var(--muted)]" };
  const pos = p.size > 0 ? "long" : "short";
  if (decision === "no_trade") return { label: "Research sees no trade here", cls: "text-[var(--muted)]" };
  const side = decision.includes("long") ? "long" : "short";
  return side === pos
    ? { label: `With the research (${decision.replace("_", " ")})`, cls: "text-[var(--long)]" }
    : { label: `Against the research (${decision.replace("_", " ")})`, cls: "text-[var(--short)]" };
}

export default async function Connections({ searchParams }: { searchParams: Promise<{ address?: string }> }) {
  const { address = "" } = await searchParams;
  const valid = isEvmAddress(address);
  let acct: Awaited<ReturnType<ReturnType<typeof hyperliquid>["account"]>> | null = null;
  let error = "";
  if (address && !valid) error = "That is not a Hyperliquid address (0x followed by 40 hex characters).";
  if (valid) {
    try {
      acct = await hyperliquid().account(address);
    } catch (e) {
      error = `Hyperliquid did not answer: ${e instanceof Error ? e.message : e}`;
    }
  }
  const research = acct
    ? Object.fromEntries(await Promise.all(acct.positions.filter((p) => p.symbol).map(async (p) => [p.symbol!, await getResearch(p.symbol!).catch(() => null)] as const)))
    : {};

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-5xl font-black">Connections</h1>
        <p className="mt-3 max-w-2xl text-[var(--muted)]">
          Check your Hyperliquid positions against Tokay&apos;s research. Read-only: paste a public address. Tokay never asks for keys or seed phrases,
          and cannot place or change orders.
        </p>
      </div>

      <form className="flex max-w-2xl flex-wrap gap-2" action="/connections" method="get">
        <input
          name="address" defaultValue={address} placeholder="0x… Hyperliquid address"
          className="min-w-0 flex-1 rounded-xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] px-4 py-3 font-mono text-sm"
        />
        <button className="btn btn-dark" type="submit">Read positions</button>
      </form>
      {error && <p className="text-[var(--short)]">{error}</p>}

      {acct && (
        <section className="space-y-3">
          <div className="text-sm text-[var(--muted)]">Account value ${fmt(acct.accountValueUsd)} across the main and xyz (stock) markets · {acct.positions.length} open positions</div>
          {acct.positions.length === 0 && <p className="text-[var(--muted)]">No open positions on this address.</p>}
          <div className="grid gap-4 md:grid-cols-2">
            {acct.positions.map((p, i) => {
              const r = p.symbol ? research[p.symbol] : null;
              const st = stance(p, r?.decision);
              const stopGap = r?.setup && p.liquidationPx ? (p.size > 0 ? r.setup.stop_loss > p.liquidationPx : r.setup.stop_loss < p.liquidationPx) : null;
              return (
                <div key={i} className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-5">
                  <div className="flex items-center justify-between">
                    <div className="font-display text-2xl font-black">{p.coin}</div>
                    <span className={`font-mono text-sm font-bold ${p.size > 0 ? "text-[var(--long)]" : "text-[var(--short)]"}`}>{p.size > 0 ? "LONG" : "SHORT"} {Math.abs(p.size)}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-sm tabular-nums">
                    <div><div className="font-sans text-xs text-[var(--muted)]">entry</div>{fmt(p.entryPx)}</div>
                    <div><div className="font-sans text-xs text-[var(--muted)]">value</div>${fmt(p.positionValueUsd)}</div>
                    <div><div className="font-sans text-xs text-[var(--muted)]">unrealized</div><span className={p.unrealizedPnlUsd >= 0 ? "text-[var(--long)]" : "text-[var(--short)]"}>${fmt(p.unrealizedPnlUsd)}</span></div>
                    <div><div className="font-sans text-xs text-[var(--muted)]">liquidation</div>{p.liquidationPx === null ? "—" : fmt(p.liquidationPx)}{p.leverage ? ` · ${p.leverage}x` : ""}</div>
                  </div>
                  <div className="mt-3 border-t border-dashed border-[var(--line)] pt-3 text-sm">
                    {r ? (
                      <>
                        <div className="flex items-center gap-2"><DecisionChip d={r.decision} /> <Link className="underline" href={`/research/${r.symbol}`}>{r.symbol} research</Link></div>
                        <div className={`mt-1 ${st.cls}`}>{st.label}</div>
                        {stopGap !== null && r.setup && (
                          <div className="mt-1 text-xs text-[var(--muted)]">
                            Research stop {fmt(r.setup.stop_loss)} {stopGap ? "is hit before your liquidation price" : "is beyond your liquidation price: the venue would close you first"}.
                          </div>
                        )}
                      </>
                    ) : (
                      <span className="text-[var(--muted)]">{p.symbol ? "Research unavailable right now." : "Tokay does not cover this market."}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="rounded-2xl border-[1.5px] border-dashed border-[var(--ink)] p-5 text-sm">
        <b>Permissions.</b> Research needs nothing. Account context here is read-only from Hyperliquid&apos;s public info API by address.
        Execution is not offered: Tokay does not hold keys and does not place orders. Centralized exchanges are not connected in this build.
      </div>
    </div>
  );
}
