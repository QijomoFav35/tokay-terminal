import { InsightsClient } from "./InsightsClient";
import "../options.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "On-chain insights", description: "Whale trades and buy and sell flow for each tokenized US stock on Solana, from CoinGecko on-chain data, with a link to the matching option.", alternates: { canonical: "/insights" }, openGraph: { title: "On-chain insights · Tokay", description: "Whale trades and buy and sell flow for each tokenized US stock on Solana, from CoinGecko on-chain data, with a link to the matching option.", url: "/insights", images: ["/opengraph-image"] } };

export default function Page() {
  return <InsightsClient />;
}
