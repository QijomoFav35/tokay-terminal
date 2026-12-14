/**
 * Token icons for each market, stored in the repo at public/logos/<SYMBOL>.png
 * (originally the images CoinGecko publishes for each xStock or coin). Served
 * from this site, so pages make no third-party image requests. A market
 * without a file falls back to the ticker monogram in TokenIcon.
 */
import fs from "node:fs";
import path from "node:path";
import { MARKETS } from "@tokay/research";

let cache: Record<string, string> | null = null;

function logoDir(): string {
  const local = path.join(process.cwd(), "public", "logos");
  return fs.existsSync(local) ? local : path.join(process.cwd(), "apps", "web", "public", "logos");
}

export async function marketLogos(): Promise<Record<string, string>> {
  if (cache) return cache;
  const dir = logoDir();
  const logos: Record<string, string> = {};
  for (const m of MARKETS) {
    if (fs.existsSync(path.join(dir, `${m.symbol}.png`))) logos[m.symbol] = `/logos/${m.symbol}.png`;
  }
  cache = logos;
  return logos;
}
