import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@skim/core"],
  serverExternalPackages: ["@solana/web3.js"],
};

export default nextConfig;
