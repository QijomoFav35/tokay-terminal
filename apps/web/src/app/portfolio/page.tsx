import { PortfolioClient } from "./PortfolioClient";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Positions", description: "Every Tokay options contract on Solana devnet, read from chain: what was paid, the maximum payout and how it settled.", alternates: { canonical: "/portfolio" }, openGraph: { title: "Positions · Tokay", description: "Every Tokay options contract on Solana devnet, read from chain: what was paid, the maximum payout and how it settled.", url: "/portfolio", images: ["/opengraph-image"] } };

export default function Portfolio() {
  return (
      <PortfolioClient />
  );
}
