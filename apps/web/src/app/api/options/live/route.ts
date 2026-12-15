import { agentKey, allAgents, decisionLog } from "@/lib/agents-server";
import { connection, positions } from "@/lib/options-server";
import { PublicKey } from "@solana/web3.js";
import { DEVNET } from "@tokay/options/devnet";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

let cache: { at: number; v: unknown } | null = null;

/** Live feed: latest agent decisions, latest contracts on chain, and running totals. Cached 15 seconds. */
export async function GET() {
  return respond(async () => {
    if (cache && Date.now() - cache.at < 15_000) return cache.v;
    const names = new Map(allAgents().map((a) => [agentKey(a.id).publicKey.toBase58(), { name: a.name, house: a.house }]));
    const all = await positions();
    const done = all.filter((p) => p.status !== "open");
    const open = all.filter((p) => p.status === "open");
    const vault = await connection().getTokenAccountBalance(new PublicKey(DEVNET.vault)).then((b) => Number(b.value.uiAmount ?? 0)).catch(() => null);
    const v = {
      at: Math.floor(Date.now() / 1000),
      totals: {
        contracts: all.length,
        premiumsUsdc: Math.round(all.reduce((a, p) => a + p.costUsdc, 0) * 100) / 100,
        paidOutUsdc: Math.round(done.reduce((a, p) => a + p.payoutUsdc, 0) * 100) / 100,
        open: open.length,
        lockedUsdc: Math.round(open.reduce((a, p) => a + p.maxPayoutUsdc, 0) * 100) / 100,
        settled: done.length,
        agents: names.size,
        premiumsOpenUsdc: Math.round(open.reduce((a, p) => a + p.costUsdc, 0) * 100) / 100,
        vaultUsdc: vault === null ? null : Math.round(vault * 100) / 100,
      },
      decisions: decisionLog(30),
      contracts: all.slice(0, 30).map((p) => {
        const who = names.get(p.buyer.toBase58());
        return { address: p.address.toBase58(), who: who?.name ?? `${p.buyer.toBase58().slice(0, 4)}…${p.buyer.toBase58().slice(-4)}`, house: who?.house ?? false, agent: !!who,
          asset: p.asset, side: p.side, strike: p.strikeUsd, expiry: p.expiry, openedAt: p.openedAt, cost: p.costUsdc, maxPayout: p.maxPayoutUsdc, status: p.status, payout: p.payoutUsdc, settlePrice: p.settlePriceUsd };
      }),
    };
    cache = { at: Date.now(), v };
    return v;
  });
}
