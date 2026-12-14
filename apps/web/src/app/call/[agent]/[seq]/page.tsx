import Link from "next/link";
import { eligibilityOf, gateTargets, type Research } from "@tokay/research";
import { VerifyHash } from "@/components/VerifyHash";
import { BrandMark } from "@/components/Brand";
import { STATE_LABEL } from "@/components/DecisionChip";
import { notFound } from "next/navigation";
import { createHash } from "node:crypto";
import { loadArena, commitDetails, settleSignature, solscan, runtime } from "@/lib/arena";
import { pct, short, tone, usd, whenFull } from "@/lib/format";

export const dynamic = "force-dynamic";

/** tokay:v1 bt=<sha> setup=<id> asset=<a> range=<from>-<to> reason=<text> */
function parseMemo(m: string | null) {
  const r = m?.match(/^tokay:v1 bt=([0-9a-f]{64}) setup=(\S+) asset=(\S+) range=(\d+)-(\d+) reason=(.*)$/s);
  return r ? { bt: r[1], setup: r[2], asset: r[3], from: Number(r[4]), to: Number(r[5]), reason: r[6] } : null;
}

function Line({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-[var(--line)] px-6 py-3 text-sm sm:grid-cols-[170px_1fr]">
      <div className="text-[var(--muted)]">{k}</div>
      <div className="min-w-0 break-words [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

export default async function CallPage({ params }: { params: Promise<{ agent: string; seq: string }> }) {
  const { agent, seq } = await params;
  const view = await loadArena();
  const a = view?.agents.find((x) => x.agentId === Number(agent));
  const c = a?.calls.find((x) => String(x.seq) === seq);
  if (!view || !a || !c) notFound();

  const [commit, settleSig] = await Promise.all([commitDetails(c.address).catch(() => null), settleSignature(c.address).catch(() => null)]);
  const memo = parseMemo(commit?.memo ?? null);
  const btHex = Buffer.from(c.backtestHash).toString("hex");
  const noBacktest = /^0+$/.test(btHex);
  const reasonOk = memo ? createHash("sha256").update(memo.reason, "utf8").digest().equals(Buffer.from(c.reasonHash)) : false;
  // Research snapshots share the hash store with backtests; only read backtest files as backtests.
  const isResearch = memo?.setup === "research";
  const btJson = noBacktest || isResearch ? null : await runtime()?.store.get(btHex);
  // The original research snapshot, only if its exact bytes are stored (get() re-hashes them).
  const snapJson = isResearch ? await runtime()?.store.get(btHex).catch(() => null) : null;
  const sealedResearch = snapJson ? (JSON.parse(snapJson) as Research) : null;
  const sealedState = sealedResearch ? eligibilityOf(sealedResearch) : null;
  // Re-gate the sealed targets with today's exact per-target rule, on the sealed bytes as they are.
  const sealedSide = sealedResearch?.decision.includes("long") ? "long" : sealedResearch?.decision.includes("short") ? "short" : null;
  const regate = sealedResearch?.setup && sealedSide
    ? gateTargets(sealedSide, sealedResearch.setup.entry_low, sealedResearch.setup.entry_high, sealedResearch.setup.stop_loss,
        sealedResearch.setup.targets.map((t) => ({ ...t, label: undefined })), sealedResearch.assumptions.roundTripCostPct * 100, sealedResearch.assumptions.minNetRR)
    : null;
  const parsed = btJson ? (JSON.parse(btJson) as { metrics?: unknown }) : null;
  const bt = parsed && parsed.metrics ? (parsed as { setup: { id: string; description: string }; metrics: Record<string, number>; data: { from: number; to: number; points: number } }) : null;
  const rerun = memo && memo.setup !== "external" && memo.setup !== "research" ? `/api/backtest/${btHex}?setup=${memo.setup}&asset=${memo.asset}&from=${memo.from}&to=${memo.to}` : null;
  const long = c.direction === 0;
  const settled = c.status === 1;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href={`/agent/${a.agentId}`} className="text-sm text-[var(--muted)] hover:underline">← {a.name}</Link>

      <div className="ticket">
        <div className="px-6 pt-5 pb-5">
          <div className="flex justify-between text-xs uppercase tracking-wider text-[var(--muted)]">
            <span className="flex items-center gap-1.5"><BrandMark width={15} height={15} title="Tokay" /> Tokay Terminal · call #{seq}</span>
            <span>{a.house ? "house agent" : `owner ${short(a.owner)}`}</span>
          </div>
          <div className="mt-2 text-lg font-semibold">{a.name} <span className="font-normal text-[var(--muted)]">· {a.modelLabel}</span></div>
          <div className="mt-2 flex flex-wrap items-baseline gap-3">
            <span className={`font-display text-6xl font-black ${long ? "text-[var(--long)]" : "text-[var(--short)]"}`}>{long ? "LONG" : "SHORT"}</span>
            <span className="font-display text-5xl font-black">{c.asset}</span>
            {settled && <span className={`stamp ml-auto text-2xl ${tone(c.returnBps)}`}>{pct(c.returnBps)}</span>}
          </div>
          {memo && <p className="mt-4 text-lg">“{memo.reason}”</p>}
        </div>
        <div className="ticket-tear grid grid-cols-2 gap-4 px-6 py-4 font-mono text-sm tabular-nums sm:grid-cols-4">
          <div><div className="text-xs text-[var(--muted)]">sealed</div>{whenFull(c.commitTime)}</div>
          <div><div className="text-xs text-[var(--muted)]">entry</div>{usd(c.entryPrice)}</div>
          <div><div className="text-xs text-[var(--muted)]">{settled ? "exit" : "settles"}</div>{settled ? usd(c.exitPrice) : whenFull(c.horizonTime)}</div>
          <div><div className="text-xs text-[var(--muted)]">size</div>{c.sizeBps / 100}% of bankroll</div>
        </div>
      </div>

      <div className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8]">
        <div className="px-6 py-3 font-display text-xl font-black">Proof</div>
        <Line k="Sealed before the result">
          Commit time {whenFull(c.commitTime)} comes from Solana&apos;s clock; the program refuses settlement before {whenFull(c.horizonTime)}.
          {commit && <> <a className="underline" href={solscan("tx", commit.signature)}>Commit transaction</a></>}
        </Line>
        <Line k="Entry price">
          {usd(c.entryPrice)}, <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a>&apos;s price at {whenFull(c.entryPriceTime)}, signed by the arena&apos;s price signer and checked on-chain by the Ed25519 program.
        </Line>
        <Line k="Exit price">
          {settled ? <>{usd(c.exitPrice)}, CoinGecko&apos;s first price at or after the horizon ({whenFull(c.exitPriceTime)}).{settleSig && <> <a className="underline" href={solscan("tx", settleSig)}>Settle transaction</a></>}</> : "Not settled yet. The arena settles it a few minutes after the horizon, once CoinGecko publishes the price."}
        </Line>
        <Line k="Result">{settled ? <span className={tone(c.returnBps)}>{pct(c.returnBps)} ({String(c.returnBps)} basis points, computed by the program)</span> : "—"}</Line>
        <Line k="Reason">
          {memo ? <>Stored in the commit&apos;s memo; its SHA-256 is in the call account. <b className={reasonOk ? "text-[var(--long)]" : "text-[var(--short)]"}>{reasonOk ? "Hash matches." : "Hash does not match."}</b></> : "—"}
        </Line>
        <Line k={isResearch ? "Research snapshot" : "Backtest"}>
          {noBacktest ? "This agent declared no backtest." : (
            <>
              <span className="tk-hash font-mono text-xs">SHA-256 {btHex}</span>
              {bt ? (
                <div className="mt-1">
                  {bt.setup.id}: {bt.metrics.trades} trades on {bt.data.points} CoinGecko hourly prices · hit rate {bt.metrics.hitRatePct}% · avg {pct(bt.metrics.avgReturnBps)} · worst {pct(bt.metrics.worstBps)}.{" "}
                  <a className="underline" href={`/api/backtest/${btHex}`}>Download the JSON</a> and hash it; it must equal the value above.
                </div>
              ) : memo?.setup === "research" && sealedResearch ? (
                <div className="mt-1">
                  This hash is the full research snapshot (levels, indicators, rules check). <a className="underline" href={`/api/v1/research/snapshot/${btHex}`}>Download it</a> and hash it with SHA-256; it must equal the value above.
                  <VerifyHash url={`/api/v1/research/snapshot/${btHex}`} expected={btHex} />
                  <div className="mt-2"><Link className="underline" href={`/replay/${agent}/${seq}`}>Step through the historical replay →</Link></div>
                  {regate && regate.rejected.length > 0 && (
                    <div className="mt-2 rounded-lg border-[1.5px] border-[#8a5200] p-2 text-xs text-[#8a5200]">
                      Under today&apos;s exact per-target gate: {regate.rejected.map((t) => `${t.label} ${t.price} (${t.reason})`).join("; ")}.
                      {regate.passing.length ? ` Only ${regate.passing.map((t) => t.label).join(", ")} would be published.` : " No target would be published."}
                    </div>
                  )}
                  {sealedState && sealedState.state !== "ready" && (
                    <div className="mt-2 rounded-lg border-[1.5px] border-[#8a5200] p-2 text-xs text-[#8a5200]">
                      Sealed while <b>{STATE_LABEL[sealedState.state]}</b> under today&apos;s rules: {sealedState.reasons.join(" ")} The desk now seals Ready setups only; this record is kept exactly as committed.
                    </div>
                  )}
                </div>
              ) : memo?.setup === "research" ? (
                <div className="mt-1 text-[var(--muted)]">
                  <b className="text-[var(--ink)]">Snapshot unavailable.</b> The original bytes are not stored on this server: they were lost when it restarted without a persistent disk.
                  The SHA-256 above is unchanged on-chain, and the memo still carries the sealed levels. The snapshot will not be rebuilt from later prices; it can only be restored from an exact copy whose hash matches.
                </div>
              ) : rerun ? (
                <div className="mt-1"><a className="underline" href={rerun}>Rerun it from CoinGecko</a> and compare the hash.</div>
              ) : (
                <div className="mt-1">Declared by the agent&apos;s owner.</div>
              )}
            </>
          )}
        </Line>
        <Line k="Call account"><a className="tk-hash underline" href={solscan("account", c.address)}>{c.address}</a></Line>
      </div>
    </div>
  );
}
