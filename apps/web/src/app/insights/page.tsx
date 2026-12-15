import { InsightsClient } from "./InsightsClient";
import "../options.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "On-chain insights · Tokay" };

export default function Page() {
  return <InsightsClient />;
}
