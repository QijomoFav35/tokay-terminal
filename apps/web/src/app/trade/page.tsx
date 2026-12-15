import { DevnetWallet } from "@/components/DevnetWallet";
import { TradeClient } from "./TradeClient";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Trade · Tokay" };

export default function Home() {
  return (
    <DevnetWallet>
      <TradeClient />
    </DevnetWallet>
  );
}
