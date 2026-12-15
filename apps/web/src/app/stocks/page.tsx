import type { Metadata } from "next";
import { getAllResearch } from "@/lib/research";
import { marketLogos } from "@/lib/logos";
import { cardRows } from "@/lib/categories";
import { sessionLine } from "@/lib/session-text";
import { CategoryHead, MarketGrid } from "@/components/MarketGrid";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Stocks & indices · Tokay" };

export default async function Stocks() {
  const [research, logos] = await Promise.all([getAllResearch().catch(() => []), marketLogos()]);
  const now = Math.floor(Date.now() / 1000);
  const s = sessionLine(now);
  return (
    <div>
      <CategoryHead title="Stocks & indices" color="var(--stocks)">
        <p>Tokens on Solana that track a US share or index fund, priced by CoinGecko. You can buy them any hour with USDC, while the shares themselves trade in US market hours.</p>
        <div className={`mk-session ${s.open ? "open" : ""}`}><i aria-hidden />{s.text}</div>
      </CategoryHead>
      <MarketGrid rows={cardRows(research, logos, now, ["stocks"])} />
      <section className="mk-section">
        <h2>Index funds</h2>
        <p>One token for a whole basket: SPYx follows the S&amp;P 500 fund and QQQx follows the Nasdaq-100 fund.</p>
        <MarketGrid rows={cardRows(research, logos, now, ["indices"])} />
      </section>
    </div>
  );
}
