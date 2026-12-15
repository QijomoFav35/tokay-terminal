import type { Metadata } from "next";
import { stablecoins } from "@/lib/categories";
import { CategoryHead, CoinTable } from "@/components/MarketGrid";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Stablecoins · Tokay" };

export default async function Stablecoins() {
  const coins = await stablecoins().catch(() => []);
  return (
    <div>
      <CategoryHead title="Stablecoins" color="var(--stable)">
        <p>Tokens built to stay at one US dollar. You pay with USDC on Tokay, and every price and size on the desk is in dollars.</p>
        <p>The largest stablecoins by market cap, live from CoinGecko, with how far each is from $1 right now.</p>
      </CategoryHead>
      {coins.length ? <CoinTable coins={coins} peg color="var(--stable)" /> : <p className="mk-lede">CoinGecko did not answer just now. Reload in a minute.</p>}
    </div>
  );
}
