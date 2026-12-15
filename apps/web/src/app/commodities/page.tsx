import type { Metadata } from "next";
import { getAllResearch } from "@/lib/research";
import { marketLogos } from "@/lib/logos";
import { cardRows, tokenizedGold } from "@/lib/categories";
import { CategoryHead, CoinTable, MarketGrid } from "@/components/MarketGrid";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Commodities · Tokay" };

export default async function Commodities() {
  const [research, logos, gold] = await Promise.all([getAllResearch().catch(() => []), marketLogos(), tokenizedGold().catch(() => [])]);
  return (
    <div>
      <CategoryHead title="Commodities" color="var(--commod)">
        <p>Gold on Solana. GLDx tracks the SPDR Gold Shares fund and is the commodity Tokay researches and trades.</p>
      </CategoryHead>
      <MarketGrid rows={cardRows(research, logos, Math.floor(Date.now() / 1000), ["commodities"])} />
      {gold.length > 0 && (
        <section className="mk-section">
          <h2>Other tokenized gold</h2>
          <p>Tokens backed by physical gold, for comparison. Live CoinGecko prices; Tokay does not research or trade these.</p>
          <CoinTable coins={gold} color="var(--commod)" />
        </section>
      )}
    </div>
  );
}
