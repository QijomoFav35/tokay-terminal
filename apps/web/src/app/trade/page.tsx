import { TradeClient } from "./TradeClient";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Trade", description: "Buy capped calls and puts on NVIDIA, Tesla, Apple and eight more US stocks, any hour, on Solana devnet. See your maximum loss, payout and breakeven before you sign.", alternates: { canonical: "/trade" }, openGraph: { title: "Trade · Tokay", description: "Buy capped calls and puts on NVIDIA, Tesla, Apple and eight more US stocks, any hour, on Solana devnet. See your maximum loss, payout and breakeven before you sign.", url: "/trade", images: ["/opengraph-image"] } };

export default function Home() {
  return (
      <TradeClient />
  );
}
