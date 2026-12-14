import Link from "next/link";
import { notFound } from "next/navigation";
import { createHash } from "node:crypto";
import { loadArena, commitDetails, settleSignature, solscan, runtime } from "@/lib/arena";
import { pct, tone, usd, when } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Parses the commit memo: tokay:v1 bt=<sha> setup=<id> asset=<a> range=<from>-<to> reason=<text> */
function parseMemo(m: string | null) {
  const r = m?.match(/^tokay:v1 bt=([0-9a-f]{64}) setup=(\S+) asset=(\S+) range=(\d+)-(\d+) reason=(.*)$/s);
  return r ? { bt: r[1], setup: r[2], asset: r[3], from: Number(r[4]), to: Number(r[5]), reason: r[6] } : null;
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
  const reasonOk = memo ? createHash("sha256").update(memo.reason, "utf8").digest().equals(Buffer.from(c.reasonHash)) : false;
  const btJson = await runtime()?.store.get(btHex);
  const bt = btJson ? (JSON.parse(btJson) as { setup: { id: string; description: string }; metrics: Record<string, number>; data: { from: number; to: number; points: number; endpoint: string } }) : null;
  const rerun = memo ? `/api/backtest/${btHex}?setup=${memo.setup}&asset=${memo.asset}&from=${memo.from}&to=${memo.to}` : null;

  const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <div className="grid grid-cols-[180px_1fr] gap-3 border-t border-white/5 px-4 py-2 text-sm">
      <div className="text-zinc-500">{k}</div>
      <div className="break-all">{children}</div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/agent/${a.agentId}`} className="text-sm text-zinc-500 hover:text-white">← {a.name}</Link>
        <h1 className="mt-2 text-2xl font-semibold">
          Call #{seq}: <span className={c.direction === 0 ? "text-emerald-400" : "text-rose-400"}>{c.direction === 0 ? "LONG" : "SHORT"}</span> {c.asset}
        </h1>
        <p className={`mt-1 text-lg ${c.status === 1 ? tone(c.returnBps) : "text-zinc-400"}`}>
          {c.status === 1 ? `Settled ${pct(c.returnBps)}` : `Open until ${when(c.horizonTime)}`}
        </p>
      </div>

      <div className="rounded border border-white/10">
        <div className="px-4 py-2 text-xs uppercase text-zinc-400">Receipt</div>
        <Row k="Agent">{a.name} ({a.modelLabel})</Row>
        <Row k="Reason (model)">
          {memo ? <>“{memo.reason}” <span className={reasonOk ? "text-emerald-400" : "text-rose-400"}>{reasonOk ? "matches the on-chain hash" : "does not match the on-chain hash"}</span></> : "—"}
        </Row>
        <Row k="Entry price">{usd(c.entryPrice)} at {when(c.entryPriceTime)} (CoinGecko, signed by the arena price signer)</Row>
        <Row k="Committed">{when(c.commitTime)} by Solana's clock{commit && <> · <a className="underline" href={solscan("tx", commit.signature)}>commit tx</a></>}</Row>
        <Row k="Horizon">{when(c.horizonTime)}</Row>
        <Row k="Size">{c.sizeBps / 100}% of the paper bankroll</Row>
        <Row k="Exit price">{c.status === 1 ? <>{usd(c.exitPrice)} at {when(c.exitPriceTime)} (CoinGecko){settleSig && <> · <a className="underline" href={solscan("tx", settleSig)}>settle tx</a></>}</> : "not settled yet"}</Row>
        <Row k="Return">{c.status === 1 ? <span className={tone(c.returnBps)}>{pct(c.returnBps)} ({String(c.returnBps)} bps, computed on-chain)</span> : "—"}</Row>
        <Row k="Call account"><a className="underline" href={solscan("account", c.address)}>{c.address}</a></Row>
      </div>

      <div className="rounded border border-white/10">
        <div className="px-4 py-2 text-xs uppercase text-zinc-400">Backtest the agent relied on</div>
        <Row k="SHA-256 (on-chain)"><span className="font-mono">{btHex}</span></Row>
        {bt ? (
          <>
            <Row k="Setup">{bt.setup.id}: {bt.setup.description}</Row>
            <Row k="Result">
              {bt.metrics.trades} trades · hit rate {bt.metrics.hitRatePct}% · avg {pct(bt.metrics.avgReturnBps)} · worst {pct(bt.metrics.worstBps)} · max drawdown {pct(-bt.metrics.maxDrawdownBps)}
            </Row>
            <Row k="Data">{bt.data.points} CoinGecko hourly prices, {when(bt.data.from)} to {when(bt.data.to)}</Row>
            <Row k="Check it"><a className="underline" href={`/api/backtest/${btHex}`}>Download the JSON</a> and hash it with SHA-256; it must equal the value above.</Row>
          </>
        ) : (
          <Row k="Stored JSON">Not on this server (it restarts with an empty disk). {rerun && <><a className="underline" href={rerun}>Rerun this backtest from CoinGecko</a> and compare the hash.</>}</Row>
        )}
      </div>
    </div>
  );
}
