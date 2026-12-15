import type { Metadata } from "next";
import { MARKETS, eligibilityAt } from "@tokay/research";
import { getAllResearch } from "@/lib/research";
import { marketLogos } from "@/lib/logos";
import { DeskClient, type WatchRow } from "./DeskClient";
import { WalletProviders } from "@/components/WalletProviders";
import "./desk.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Trade desk · Tokay Terminal" };

/**
 * The trade desk: CoinGecko evidence, your size and loss budget, a verdict with
 * its reasons, and the original Solana record to verify. Any trade is built
 * and checked here and signed by the user's own wallet.
 */
export default async function Desk({ searchParams }: { searchParams: Promise<{ symbol?: string; size?: string; budget?: string }> }) {
  const sp = await searchParams;
  const [research, logos] = await Promise.all([getAllResearch().catch(() => []), marketLogos()]);
  const now = Math.floor(Date.now() / 1000);
  // The desk is for tokenized stocks: the screener and the pitch are about their fair value.
  const rows: WatchRow[] = MARKETS.filter((m) => m.kind === "stock").map((m) => {
    const r = research.find((x) => x.symbol === m.symbol);
    return {
      symbol: m.symbol, name: m.name, kind: m.kind, logo: logos[m.symbol] ?? null,
      price: r?.reference_price ?? null,
      change24hPct: r?.analysis.change24hPct ?? null,
      state: r ? eligibilityAt(r, now).state : "unavailable",
      direction: r ? (r.decision.includes("long") ? "long" : r.decision.includes("short") ? "short" : "none") : "none",
      asOf: r?.as_of_unix ?? null,
    };
  });
  // With no ?symbol=, open on a market the desk can actually quote: a long that is
  // ready, else a long waiting for its entry band, else the first market.
  const asked = MARKETS.filter((m) => m.kind === "stock").find((m) => m.symbol.toLowerCase() === (sp.symbol ?? "").toLowerCase())?.symbol;
  const quotable = rows.find((r) => r.direction === "long" && r.state === "ready") ?? rows.find((r) => r.direction === "long" && r.state === "wait");
  const initial = asked ?? quotable?.symbol ?? "NVDAx";
  const size = Number(sp.size) > 0 ? Number(sp.size) : 500;
  const budget = Number(sp.budget) > 0 ? Number(sp.budget) : 100;
  return (
    <WalletProviders>
      <DeskClient rows={rows} initialSymbol={initial} initialSize={size} initialBudget={budget} />
    </WalletProviders>
  );
}
