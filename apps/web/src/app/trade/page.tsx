import { DevnetWallet } from "@/components/DevnetWallet";
import { TradeClient } from "./TradeClient";
import "../options.css";

export const metadata = { title: "Trade · Tokay" };

export default function Home() {
  return (
    <DevnetWallet>
      <TradeClient />
    </DevnetWallet>
  );
}
