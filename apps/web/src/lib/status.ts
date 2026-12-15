/** Live health of every part of Tokay, each check with its own result and timing (30-second cache). */
import { PublicKey } from "@solana/web3.js";
import { DEVNET } from "@tokay/options/devnet";
import { CG, cached } from "./desk";
import { connection, positions, priceSigner, spot } from "./options-server";
import { decisionLog } from "./agents-server";
import { insights } from "./insights";

export type Level = "ok" | "warn" | "down";
export interface Check { name: string; level: Level; detail: string; ms: number }

async function timed(name: string, f: () => Promise<{ level: Level; detail: string }>): Promise<Check> {
  const t = Date.now();
  try { return { name, ...(await f()), ms: Date.now() - t }; } catch (e) { return { name, level: "down", detail: (e instanceof Error ? e.message : String(e)).slice(0, 120), ms: Date.now() - t }; }
}
const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function status() {
  return cached("status", 30, async () => {
    const now = Math.floor(Date.now() / 1000);
    const c = connection();
    const all = await positions().catch(() => null);
    const checks = await Promise.all([
      timed("Solana devnet", async () => { const slot = await c.getSlot(); return { level: "ok", detail: `Slot ${slot.toLocaleString()}` }; }),
      timed("Pool vault", async () => {
        const v = Number((await c.getTokenAccountBalance(new PublicKey(DEVNET.vault))).value.uiAmount ?? 0);
        const locked = (all ?? []).filter((p) => p.status === "open").reduce((a, p) => a + p.maxPayoutUsdc, 0);
        return { level: v > locked ? "ok" : "down", detail: `${usd(v)} in the vault, ${usd(locked)} locked for open contracts` };
      }),
      timed("Signer balance", async () => {
        const k = priceSigner();
        if (!k) return { level: "down", detail: "Signer key not set" };
        const sol = (await c.getBalance(k.publicKey)) / 1e9;
        return { level: sol > 2 ? "ok" : sol > 0.5 ? "warn" : "down", detail: `${sol.toFixed(2)} devnet SOL for settlement and agent fees` };
      }),
      timed("Price feed: Hyperliquid", async () => {
        const s = await spot("NVDAx");
        const hl = s?.sources.find((x) => /hyperliquid/i.test(x.venue));
        return hl ? { level: "ok", detail: `NVDA perp ${usd(hl.usd)}` } : { level: "down", detail: "No Hyperliquid price" };
      }),
      timed("CoinGecko API", async () => {
        const r = await fetch(`${CG}/ping`, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_PRO_API_KEY ?? "" }, cache: "no-store", signal: AbortSignal.timeout(8_000) });
        return { level: r.ok ? "ok" : "down", detail: r.ok ? "Pro API answering" : `HTTP ${r.status}` };
      }),
      timed("Settlement", async () => {
        if (!all) return { level: "down", detail: "Could not read positions" };
        const overdue = all.filter((p) => p.status === "open" && p.expiry < now - 15 * 60).length;
        const last = all.filter((p) => p.status !== "open").sort((a, b) => b.expiry - a.expiry)[0];
        return { level: overdue ? "warn" : "ok", detail: `${overdue ? `${overdue} contract${overdue > 1 ? "s" : ""} past expiry by 15+ min` : "Nothing overdue"}${last ? `; last expiry settled ${Math.round((now - last.expiry) / 60)} min ago` : ""}` };
      }),
      timed("Agents", async () => {
        const d = decisionLog(1)[0];
        if (!d) return { level: "warn", detail: "No decisions yet" };
        const m = Math.round((now - d.at) / 60);
        return { level: m <= 30 ? "ok" : m <= 90 ? "warn" : "down", detail: `Last decision ${m} min ago (${d.name}, ${d.outcome})` };
      }),
      timed("On-chain insights", async () => {
        const r = await insights();
        const m = Math.round((now - r.at) / 60);
        return { level: m <= 20 ? "ok" : "warn", detail: `${r.cards.filter((x) => x.pool).length} of ${r.cards.length} stocks read, ${m} min ago` };
      }),
    ]);
    const level: Level = checks.some((x) => x.level === "down") ? "down" : checks.some((x) => x.level === "warn") ? "warn" : "ok";
    return { at: now, level, checks };
  });
}
