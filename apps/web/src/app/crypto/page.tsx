import type { Metadata } from "next";
import { getAllResearch } from "@/lib/research";
import { marketLogos } from "@/lib/logos";
import { cardRows } from "@/lib/categories";
import { CategoryHead, MarketGrid } from "@/components/MarketGrid";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Crypto · Tokay" };

export default async function Crypto() {
  const [research, logos] = await Promise.all([getAllResearch().catch(() => []), marketLogos()]);
  return (
    <div>
      <CategoryHead title="Crypto" color="var(--crypto)">
        <p>Bitcoin, Ether and Solana, priced by CoinGecko. Crypto markets never close, so a setup can fill at any hour.</p>
      </CategoryHead>
      <MarketGrid rows={cardRows(research, logos, Math.floor(Date.now() / 1000), ["crypto"])} />
    </div>
  );
}
