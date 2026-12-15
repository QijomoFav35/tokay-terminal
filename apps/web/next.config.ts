import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Earlier pages of the site: old links land on the trade ticket, or the proof page for the track record.
  async redirects() {
    const toHome = ["/stocks", "/crypto", "/commodities", "/stablecoins", "/around-the-clock", "/markets", "/desk", "/desk/:path*", "/arena", "/arena/:path*",
      "/leaderboard", "/setups", "/setups/:path*", "/research/:path*", "/replay/:path*", "/call/:path*", "/agent/:path*", "/enter", "/how", "/connections"];
    return [
      ...toHome.map((source) => ({ source, destination: source.startsWith("/desk") ? "/trade" : "/", permanent: false })),
      { source: "/track-record", destination: "/proof", permanent: false },
    ];
  },
  serverExternalPackages: ["@solana/web3.js", "@tokay/agents", "@tokay/arena-client", "@tokay/backtest", "@tokay/options", "@tokay/research", "@tokay/venues"],
};

export default nextConfig;
