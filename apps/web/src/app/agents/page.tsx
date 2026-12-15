import { AgentsClient } from "./AgentsClient";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Agents", description: "Option-trading agents on Solana devnet: written rules, a check against each stock's own history, and results read from chain.", alternates: { canonical: "/agents" }, openGraph: { title: "Agents · Tokay", description: "Option-trading agents on Solana devnet: written rules, a check against each stock's own history, and results read from chain.", url: "/agents", images: ["/opengraph-image"] } };

export default function Agents() {
  return <AgentsClient />;
}
