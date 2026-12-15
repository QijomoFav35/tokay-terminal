import { status } from "@/lib/status";
import "../options.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Status", description: "Live health of Tokay: Solana devnet, the pool vault, price feeds, the CoinGecko API, settlement, agents and insights.", alternates: { canonical: "/status" }, openGraph: { title: "Status · Tokay", description: "Live health of Tokay: Solana devnet, the pool vault, price feeds, the CoinGecko API, settlement, agents and insights.", url: "/status", images: ["/opengraph-image"] } };

const LABEL = { ok: "All systems working", warn: "Working, with a warning", down: "Something is down" } as const;

export default async function Status() {
  const s = await status();
  return (
    <div className="op-wrap" style={{ maxWidth: 820 }}>
      <section className="op-hero">
        <h1>Status</h1>
        <p>Every part of Tokay checked live. Refreshes every 30 seconds; reload to update. Raw data: <a className="underline" href="/api/status">/api/status</a>.</p>
      </section>
      <div className={`st-banner st-${s.level}`}><span className="st-dot" aria-hidden /> {LABEL[s.level]} <span className="op-muted op-small">· checked {new Date(s.at * 1000).toUTCString().slice(17, 25)} UTC</span></div>
      <section className="op-card">
        {s.checks.map((c) => (
          <div key={c.name} className="st-row">
            <span className={`st-dot st-${c.level}`} aria-hidden />
            <b>{c.name}</b>
            <span className="op-muted">{c.detail}</span>
            <span className="op-muted op-small tabular-nums">{c.ms} ms</span>
          </div>
        ))}
      </section>
    </div>
  );
}
