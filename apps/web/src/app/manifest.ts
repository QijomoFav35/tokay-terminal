import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Tokay: US stock options on Solana",
    short_name: "Tokay",
    description: "Calls and puts on 11 US stocks, 24/7 on Solana devnet. The most you can lose is what you pay.",
    start_url: "/trade",
    display: "standalone",
    background_color: "#e9edf0",
    theme_color: "#0d0f14",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
