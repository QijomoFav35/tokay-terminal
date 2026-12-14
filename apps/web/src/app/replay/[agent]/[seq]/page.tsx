import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createHash } from "node:crypto";
import { eligibilityOf, gateTargets, type Research } from "@tokay/research";
import { loadArena, commitDetails, settleSignature, solscan, runtime, unescapeMemo } from "@/lib/arena";
import { VerifyHash } from "@/components/VerifyHash";
import { BrandMark } from "@/components/Brand";
import "../../../desk/desk.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Historical replay · Tokay Terminal" };

const et = (unix: number) =>
  new Date(unix * 1000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

/**
 * Historical replay of one sealed call, built only from evidence anyone can
 * check: the Solana call account, its commit transaction and memo, and the
 * sealed snapshot when its stored bytes still hash to the on-chain value.
 * Anything that was not recorded is shown as unavailable, never reconstructed.
 */
export default async function Replay({ params }: { params: Promise<{ agent: string; seq: string }> }) {
  const { agent, seq } = await params;
  const view = await loadArena();
  const a = view?.agents.find((x) => x.agentId === Number(agent));
  const c = a?.calls.find((x) => String(x.seq) === seq);
  if (!a || !c) notFound();

  const hash = Buffer.from(c.backtestHash).toString("hex");
  const stored = await runtime()?.store.get(hash).catch(() => null);
  // The store re-hashes on read; check again here so this page vouches for nothing it has not hashed.
  const verified = stored != null && createHash("sha256").update(stored, "utf8").digest("hex") === hash;
  const snap = verified ? (JSON.parse(stored!) as Research) : null;
  const isResearch = !!snap?.schema_version;
  const [commit, settleSig] = await Promise.all([commitDetails(c.address).catch(() => null), settleSignature(c.address).catch(() => null)]);
  const memo = commit?.memo ? unescapeMemo(commit.memo) : null;
  // The call account stores SHA-256 of the memo's reason text; check it before showing that text as sealed.
  const reasonText = memo && memo.includes(" reason=") ? memo.slice(memo.indexOf(" reason=") + 8) : null;
  const reasonVerified = reasonText !== null && createHash("sha256").update(reasonText, "utf8").digest("hex") === Buffer.from(c.reasonHash).toString("hex");
  const memoNamesHash = memo !== null && memo.includes(`bt=${Buffer.from(c.backtestHash).toString("hex")}`);
  const side = c.direction === 0 ? "long" : "short";
  const settled = c.status === 1;
  const commitT = Number(c.commitTime), entryT = Number(c.entryPriceTime), horizonT = Number(c.horizonTime);
  const sealedState = snap && isResearch ? eligibilityOf(snap) : null;
  const regate = snap?.setup && isResearch
    ? gateTargets(side, snap.setup.entry_low, snap.setup.entry_high, snap.setup.stop_loss, snap.setup.targets.map((t) => ({ ...t, label: undefined })), snap.assumptions.roundTripCostPct * 100, snap.assumptions.minNetRR)
    : null;

  return (
    <div className="tk-desk">
      <div className="panel pad" style={{ maxWidth: 980, margin: "0 auto" }}>
        <div className="between replay-head">
          <div className="flex">
            <BrandMark width={22} height={23} />
            <h2>Historical replay · {a.name} · call #{seq}</h2>
          </div>
          <span className="tag">Historical, sealed {et(commitT)}</span>
        </div>
        <p style={{ marginTop: 8 }}>
          Every value below comes from the Solana call account, its commit transaction, or the sealed snapshot after its SHA-256 is checked. Nothing here was recomputed with later prices, and no trade is simulated.
        </p>

        <ol className="replay">
          <li>
            <h3>1 · Evidence at the moment of sealing</h3>
            {snap && isResearch ? (
              <>
                <p><span className="tag green">Verified</span> The stored snapshot hashes to the on-chain value <span className="src tk-hash">{hash}</span>.</p>
                <VerifyHash url={`/api/v1/research/snapshot/${hash}`} expected={hash} />
                <div className="facts">
                  <div><small>Research time</small><b>{et(snap.as_of_unix)}</b></div>
                  <div><small>CoinGecko reference</small><b>{usd(snap.reference_price)}</b></div>
                  <div><small>Decision</small><b>{snap.decision}</b></div>
                </div>
                {snap.setup && (
                  <div className="facts">
                    <div><small>Entry band</small><b>{snap.setup.entry_low}–{snap.setup.entry_high}</b></div>
                    <div><small>Stop</small><b className="neg">{snap.setup.stop_loss}</b></div>
                    <div><small>Targets as sealed</small><b className="pos">{snap.setup.targets.map((t, i) => `${t.label ?? `T${i + 1}`} ${t.price} (${t.netRR}R)`).join(" · ")}</b></div>
                  </div>
                )}
                <ul className="plain src">
                  {snap.evidence.map((e, i) => <li key={i}>CoinGecko GET {e.endpoint} · fetched {e.fetchedAt}{e.points ? ` · ${e.points} points` : ""}</li>)}
                </ul>
              </>
            ) : snap ? (
              <p><span className="tag green">Verified</span> The stored bytes hash to the on-chain value, but this call is an agent backtest, not a research snapshot. <Link className="underline" href={`/call/${agent}/${seq}`}>See the receipt</Link>.</p>
            ) : (
              <>
                <p><span className="tag">Unavailable</span> The snapshot bytes for <span className="src tk-hash">{hash}</span> are not stored, so its indicators and evidence cannot be shown. They are never rebuilt from later prices. The hash itself is on-chain and unchanged.</p>
                {reasonVerified ? (
                  <p>
                    <span className="tag green">Verified</span> The sealed levels survive in the commit memo: SHA-256 of its reason text equals the call account&apos;s reason hash{memoNamesHash ? ", and the memo names this snapshot hash" : ""}.
                    <span className="src tk-hash" style={{ display: "block", marginTop: 6 }}>{reasonText}</span>
                  </p>
                ) : (
                  <p><span className="tag">Unavailable</span> The memo&apos;s reason text could not be checked against the on-chain reason hash, so it is not shown as sealed.</p>
                )}
              </>
            )}
          </li>

          <li>
            <h3>2 · Your sizing at that moment</h3>
            <p><span className="tag">Unavailable</span> No route quote was recorded when this call was sealed, so any size, cost or loss figure for that moment would be invented. None is shown.</p>
            <p style={{ fontSize: 12 }}>To see how sizing works, use the separate <Link className="underline" href="/desk/example">educational example</Link>. It has fixed inputs and no connection to this call.</p>
          </li>

          <li>
            <h3>3 · How today&apos;s rules read the sealed bytes</h3>
            {sealedState ? (
              <ul className="plain">
                <li><b>Shared state:</b> {sealedState.state === "ready" ? "Ready" : `${sealedState.state}: ${sealedState.reasons.join(" ")}`}</li>
                {regate && (
                  <li>
                    <b>Exact per-target gate:</b>{" "}
                    {regate.rejected.length ? `${regate.rejected.map((t) => `${t.label} ${t.price}: ${t.reason}`).join("; ")}.` : "every sealed target passes."}
                    {regate.rejected.length ? (regate.passing.length ? ` Only ${regate.passing.map((t) => t.label).join(", ")} would be published.` : " No target would be published.") : ""}
                  </li>
                )}
                <li style={{ fontSize: 12 }}>This is today&apos;s rule applied to the original bytes, for transparency. The sealed record itself is unchanged.</li>
              </ul>
            ) : (
              <p><span className="tag">Unavailable</span> Needs the verified snapshot.</p>
            )}
          </li>

          <li>
            <h3>4 · The commitment on Solana</h3>
            <ul className="plain">
              <li><b>Direction:</b> {side.toUpperCase()}</li>
              <li><b>Entry price:</b> {usd(Number(c.entryPrice) / 1e8)}, a CoinGecko price signed at {et(entryT)} and verified by the program</li>
              <li><b>Committed:</b> {et(commitT)} · <b>Horizon:</b> {et(horizonT)}</li>
              <li><b>Call account:</b> <a className="underline tk-hash" href={solscan("account", c.address)}>{c.address}</a></li>
              {commit && <li><b>Commit transaction:</b> <a className="underline tk-hash" href={solscan("tx", commit.signature)}>{commit.signature}</a></li>}
              {memo && <li><b>Memo:</b> <span className="src tk-hash">{memo}</span></li>}
            </ul>
          </li>

          <li>
            <h3>5 · Outcome</h3>
            {settled ? (
              <ul className="plain">
                <li><b>Settled</b> at {usd(Number(c.exitPrice) / 1e8)}, a CoinGecko price signed at {et(Number(c.exitPriceTime))}{settleSig ? <> · <a className="underline" href={solscan("tx", settleSig)}>settlement transaction</a></> : null}</li>
                <li><b>Directional result at the horizon:</b> {(Number(c.returnBps) / 100).toFixed(2)}% ({String(c.returnBps)} basis points, computed by the program)</li>
              </ul>
            ) : (
              <p><span className="tag amber">Open</span> Settles at the horizon, {et(horizonT)}, from a signed CoinGecko price.</p>
            )}
            <p style={{ fontSize: 12, marginTop: 8 }}>
              <span className="tag">Not recorded</span> Whether the stop or a target was touched first is not recorded on-chain or in the snapshot, so it is not shown. This record is an expiry score, not a stop or target outcome.
            </p>
          </li>
        </ol>
        <p className="note"><Link className="underline" href={`/call/${agent}/${seq}`}>Full receipt</Link> · <Link className="underline" href="/desk">Back to the trade desk</Link></p>
      </div>
    </div>
  );
}
