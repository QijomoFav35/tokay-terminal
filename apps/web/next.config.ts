import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pages folded into the screener: old links land on it.
  async redirects() {
    return ["/stocks", "/crypto", "/commodities", "/stablecoins", "/around-the-clock", "/markets"].map((source) => ({ source, destination: "/", permanent: false }));
  },
  serverExternalPackages: ["@solana/web3.js", "@tokay/agents", "@tokay/arena-client", "@tokay/backtest", "@tokay/options", "@tokay/research", "@tokay/venues"],
};

export default nextConfig;
