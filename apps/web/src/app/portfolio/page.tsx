import { DevnetWallet } from "@/components/DevnetWallet";
import { PortfolioClient } from "./PortfolioClient";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Tokay · positions" };

export default function Portfolio() {
  return (
    <DevnetWallet>
      <PortfolioClient />
    </DevnetWallet>
  );
}
