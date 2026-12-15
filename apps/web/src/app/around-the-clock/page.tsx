import type { Metadata } from "next";
import Link from "next/link";
import { getAllResearch } from "@/lib/research";
import { marketLogos } from "@/lib/logos";
import { cardRows } from "@/lib/categories";
import { sessionLine } from "@/lib/session-text";
import { CategoryHead, MarketGrid } from "@/components/MarketGrid";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "24/7 trading · Tokay" };

export default async function AroundTheClock() {
  const [research, logos] = await Promise.all([getAllResearch().catch(() => []), marketLogos()]);
  const now = Math.floor(Date.now() / 1000);
  const s = sessionLine(now);
  return (
    <div>
      <CategoryHead title="24/7 trading" color="var(--acc)">
        <p>Every market on Tokay trades around the clock, weekends included, because the tokens live on Solana.</p>
        <div className={`mk-session ${s.open ? "open" : ""}`}><i aria-hidden />{s.text}</div>
      </CategoryHead>
      <section className="mk-section" style={{ marginTop: 8 }}>
        <h2>What changes when Wall Street is closed</h2>
        <p>When the US market is shut, a stock token still trades, but the real shares do not. Its price can then jump at the next open to catch up with news. Tokay flags this on every stock setup outside market hours. Crypto has no closing bell, so nothing changes there. Exchange holidays are not shown in the opening time above.</p>
      </section>
      <section className="mk-section">
        <h2>Open right now</h2>
        <p>All {research.length || 17} markets. Tap one to size a trade on the desk.</p>
        <MarketGrid rows={cardRows(research, logos, now)} />
      </section>
      <p className="mk-lede" style={{ marginTop: 28 }}><Link className="underline" href="/how">How Tokay checks a trade</Link></p>
    </div>
  );
}
