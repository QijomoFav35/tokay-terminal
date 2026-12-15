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
  // Clickjacking: no other site may frame Tokay (a framed page could trick a wallet signature).
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
  serverExternalPackages: ["@solana/web3.js", "@tokay/agents", "@tokay/arena-client", "@tokay/backtest", "@tokay/options", "@tokay/research", "@tokay/venues"],
};

export default nextConfig;
