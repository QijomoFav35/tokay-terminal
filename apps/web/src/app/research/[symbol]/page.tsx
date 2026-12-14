import Link from "next/link";
import { notFound } from "next/navigation";
import { MARKETS } from "@tokay/research";
import { getResearch } from "@/lib/research";
import { loadArena } from "@/lib/arena";
import { DecisionChip, STATE_LABEL } from "@/components/DecisionChip";
import { marketLogos } from "@/lib/logos";
import { TokenIcon } from "@/components/TokenIcon";
import { stateNow } from "@/lib/research";
import { Ticket } from "@/components/Ticket";
import { hyperliquid } from "@/lib/venues";
import { HL_MAP } from "@tokay/venues";

export const dynamic = "force-dynamic";

const fmt = (v: number) => (!Number.isFinite(v) ? "—" : v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
const STATUS: Record<string, string> = { pass: "text-[var(--long)]", warn: "text-[#a86300]", fail: "text-[var(--short)]" };

export default async function ResearchPage({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const m = MARKETS.find((x) => x.symbol.toLowerCase() === symbol.toLowerCase());
  if (!m) notFound();
  const logos = await marketLogos();
  const [r, view, hlIns, hlBook] = await Promise.all([
    getResearch(m.symbol).catch(() => null),
    loadArena().catch(() => null),
    HL_MAP[m.symbol] ? hyperliquid().instruments().then((l) => l.find((i) => i.symbol === m.symbol) ?? null).catch(() => null) : Promise.resolve(null),
    HL_MAP[m.symbol] ? hyperliquid().book(m.symbol).catch(() => null) : Promise.resolve(null),
  ]);
  if (!r) return <p>Research for {m.symbol} is unavailable right now: CoinGecko did not answer. Try again shortly.</p>;
  const s = r.setup;
  const now = stateNow(r);
  const a = r.analysis;
  const sealed = (view?.agents ?? []).flatMap((ag) => ag.calls.filter((c) => c.asset === m.symbol).map((c) => ({ c, ag }))).sort((x, y) => Number(y.c.commitTime - x.c.commitTime));
  const side = r.decision.includes("long") ? "long" : r.decision.includes("short") ? "short" : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/markets" className="text-sm text-[var(--muted)] hover:underline">← Markets</Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-3 font-display text-5xl font-black"><TokenIcon symbol={m.symbol} src={logos[m.symbol]} size={44} />{m.symbol} <span className="text-2xl text-[var(--muted)]">{m.name}</span></h1>
          <div className="mt-1 font-mono text-2xl tabular-nums">
            ${fmt(r.reference_price)}{" "}
            {a.change24hPct !== null && <span className={a.change24hPct >= 0 ? "text-[var(--long)]" : "text-[var(--short)]"}>{a.change24hPct > 0 ? "+" : ""}{a.change24hPct.toFixed(2)}% 24h</span>}
          </div>
          <div className="text-xs text-[var(--muted)]">{a.session} · as of {new Date(r.as_of_unix * 1000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET · price data by <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a></div>
        </div>
        <a className="btn text-sm" href={`/api/v1/research/${m.symbol}`}>Raw JSON</a>
      </div>

      {/* 1. What's happening */}
      <section className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-6">
        <div className="text-xs uppercase tracking-wider text-[var(--muted)]">What&apos;s happening</div>
        <p className="mt-2 text-lg">{a.summary}</p>
        <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          {(["daily", "hourly"] as const).map((tf) => (
            <div key={tf} className="rounded-xl border border-[var(--line)] p-3 font-mono tabular-nums">
              <div className="mb-1 font-sans text-xs uppercase tracking-wider text-[var(--muted)]">{tf} · trend {a[tf].trend}</div>
              EMA20 {fmt(a[tf].ema20)} · EMA50 {fmt(a[tf].ema50)}<br />RSI14 {fmt(a[tf].rsi14)} · ATR14 {fmt(a[tf].atr14)}{tf === "daily" ? ` (${a.daily.atrPct}%)` : ""}
            </div>
          ))}
          <div className="rounded-xl border border-[var(--line)] p-3 font-mono text-sm tabular-nums">
            <div className="mb-1 font-sans text-xs uppercase tracking-wider text-[var(--muted)]">Support (daily swings)</div>
            {a.supports.length ? a.supports.map((l) => `${fmt(l.price)} ×${l.touches}`).join(" · ") : "none below"}
          </div>
          <div className="rounded-xl border border-[var(--line)] p-3 font-mono text-sm tabular-nums">
            <div className="mb-1 font-sans text-xs uppercase tracking-wider text-[var(--muted)]">Resistance (daily swings)</div>
            {a.resistances.length ? a.resistances.map((l) => `${fmt(l.price)} ×${l.touches}`).join(" · ") : "none above"}
          </div>
        </div>
        {a.perps.length > 0 && (
          <div className="mt-3 text-sm text-[var(--muted)]">
            Stock perps (live, CoinGecko derivatives): {a.perps.map((p) => `${p.venue} $${fmt(p.usd)} (${p.basisPct > 0 ? "+" : ""}${p.basisPct}% vs token${p.fundingRate !== null ? `, funding ${p.fundingRate}` : ""})`).join(" · ")}
          </div>
        )}
      </section>

      <section className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-xs uppercase tracking-wider text-[var(--muted)]">Where to trade it</div>
          <span className="text-xs text-[var(--muted)]">Read-only venue data · <Link className="underline" href="/connections">check your positions</Link></span>
        </div>
        <div className="mt-3 grid gap-3 font-mono text-sm tabular-nums sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--line)] p-3">
            <div className="font-sans text-xs uppercase tracking-wider text-[var(--muted)]">Spot token on Solana</div>
            {m.symbol} ${fmt(r.reference_price)} (CoinGecko)
          </div>
          {hlIns ? (
            <div className="rounded-xl border border-[var(--line)] p-3">
              <div className="font-sans text-xs uppercase tracking-wider text-[var(--muted)]">Hyperliquid perp {hlIns.coin}</div>
              mark ${fmt(hlIns.markPx)} ({((hlIns.markPx / r.reference_price - 1) * 100).toFixed(2)}% vs token) · funding {hlIns.fundingAprPct}%/yr
              <br />24h volume ${hlIns.dayVolumeUsd.toLocaleString("en-US")} · max {hlIns.maxLeverage}x{hlBook ? ` · spread ${hlBook.spreadBps} bps` : ""}
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--line)] p-3 font-sans text-[var(--muted)]">
              No Hyperliquid perp tracks {m.symbol} directly{m.symbol === "GLDx" ? " (xyz:GOLD is a gold perp, not the GLD ETF)" : ""}.
            </div>
          )}
        </div>
      </section>

      {/* 2 + 3. Is there a trade, and where */}
      <section className={`rounded-2xl border-[2px] p-6 ${side === "long" ? "border-[var(--long)]" : side === "short" ? "border-[var(--short)]" : "border-[var(--ink)]"} bg-[#fffdf8]`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs uppercase tracking-wider text-[var(--muted)]">Is there a trade?</div>
          <DecisionChip r={r} big />
        </div>
        {s ? (
          <>
            <div className="mt-4 grid gap-3 font-mono tabular-nums sm:grid-cols-4">
              <div><div className="font-sans text-xs text-[var(--muted)]">Entry zone</div><div className="text-xl">{fmt(s.entry_low)}–{fmt(s.entry_high)}</div></div>
              <div><div className="font-sans text-xs text-[var(--muted)]">Stop</div><div className="text-xl text-[var(--short)]">{fmt(s.stop_loss)}</div></div>
              {s.targets.map((t, i) => (
                <div key={i}><div className="font-sans text-xs text-[var(--muted)]">{t.label ?? `T${i + 1}`} · {t.netRR}R net</div><div className="text-xl text-[var(--long)]">{fmt(t.price)}</div><div className="font-sans text-xs text-[var(--muted)]">{t.basis}</div></div>
              ))}
            </div>
            <div className="mt-4 space-y-1 text-sm">
              <div><b>Trigger:</b> {s.trigger}</div>
              <div><b>Invalidation:</b> {s.invalidation}</div>
              <div><b>Expires:</b> {new Date(s.expires_unix * 1000).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET</div>
            </div>
          </>
        ) : (
          <p className="mt-3 text-[var(--muted)]">{r.decision === "unavailable" ? "Not enough fresh data to decide." : "No setup qualifies right now. The reasons are below; the verdict changes when they do."}</p>
        )}
        {now.state !== "ready" && (
          <div className="mt-5 rounded-xl border-[1.5px] border-[#8a5200] p-4 text-sm">
            <div className="font-mono text-xs font-bold uppercase text-[#8a5200]">Why it is {STATE_LABEL[now.state]} now</div>
            <ul className="mt-2 list-disc space-y-1 pl-5">{now.blockers.map((b, i) => <li key={i}><span className="font-mono text-xs uppercase">{STATE_LABEL[b.state]}</span> {b.reason}</li>)}</ul>
          </div>
        )}
        <div className="mt-5">
          <div className="text-xs uppercase tracking-wider text-[var(--muted)]">Why</div>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>
      </section>

      <section className="grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-5">
          <div className="flex items-center justify-between">
            <div className="font-display text-xl font-black">Rules check</div>
            <span className="font-mono text-xs uppercase">{r.auditor.verdict}</span>
          </div>
          <ul className="mt-3 space-y-2 text-sm">
            {r.auditor.findings.map((f, i) => (
              <li key={i}><span className={`font-mono text-xs uppercase ${STATUS[f.status]}`}>{f.status}</span> <b>{f.check}:</b> {f.detail}</li>
            ))}
            {(r.rejected_targets ?? []).map((t) => (
              <li key={t.label}><span className="font-mono text-xs uppercase text-[var(--short)]">rejected</span> <b>{t.label} {fmt(t.price)}</b> ({t.basis}): {t.reason}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8] p-5">
          <div className="font-display text-xl font-black">Evidence</div>
          <ul className="mt-3 space-y-2 font-mono text-xs">
            {r.evidence.map((e, i) => (
              <li key={i} className="break-all">GET {e.endpoint.split("&x_cg")[0]}<br /><span className="text-[var(--muted)]">fetched {e.fetchedAt}{e.points ? ` · ${e.points} points` : ""}{e.lastPointAt ? ` · last ${e.lastPointAt}` : ""}</span></li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-[var(--muted)]">Assumes {r.assumptions.roundTripCostPct}% round-trip costs; minimum {r.assumptions.minNetRR}R net. {r.disclaimer}</p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 font-display text-2xl font-black">Sealed calls on {m.symbol}</h2>
        {sealed.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{sealed.slice(0, 8).map(({ c, ag }) => <Ticket key={c.address} c={c} a={ag} />)}</div>
        ) : (
          <p className="text-sm text-[var(--muted)]">None yet. The desk seals each actionable long or short it publishes; agents in the arena can call this market too.</p>
        )}
      </section>
    </div>
  );
}
