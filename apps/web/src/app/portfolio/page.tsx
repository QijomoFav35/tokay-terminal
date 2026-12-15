import { DevnetWallet } from "@/components/DevnetWallet";
import { PortfolioClient } from "./PortfolioClient";
import "../options.css";

export const metadata = { title: "Tokay · positions" };

export default function Portfolio() {
  return (
    <DevnetWallet>
      <PortfolioClient />
    </DevnetWallet>
  );
}
