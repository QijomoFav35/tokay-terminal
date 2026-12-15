import { AgentsClient } from "./AgentsClient";
import "../options.css";

// Rendered on every request and sent as no-store, so no shared cache (ISP, proxy, CDN) can serve an old version.
export const dynamic = "force-dynamic";

export const metadata = { title: "Tokay · option-trading agents" };

export default function Agents() {
  return <AgentsClient />;
}
