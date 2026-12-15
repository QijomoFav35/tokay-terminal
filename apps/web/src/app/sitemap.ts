import type { MetadataRoute } from "next";

const BASE = "https://tokay-terminal.onrender.com";
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { path: "/", p: 1 }, { path: "/trade", p: 0.9 }, { path: "/insights", p: 0.8 }, { path: "/agents", p: 0.7 },
    { path: "/proof", p: 0.7 }, { path: "/docs", p: 0.7 }, { path: "/portfolio", p: 0.5 }, { path: "/status", p: 0.3 },
  ].map(({ path, p }) => ({ url: `${BASE}${path}`, lastModified: now, changeFrequency: "daily" as const, priority: p }));
}
