import { DevnetWallet } from "@/components/DevnetWallet";
import { TradeClient } from "./TradeClient";
import "./options.css";

export const metadata = { title: "Tokay · options on the real share price" };

export default function Home() {
  return (
    <DevnetWallet>
      <TradeClient />
    </DevnetWallet>
  );
}
