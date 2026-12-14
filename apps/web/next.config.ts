import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@solana/web3.js", "@tokay/agents", "@tokay/arena-client", "@tokay/backtest", "@tokay/research", "@tokay/venues"],
};

export default nextConfig;
