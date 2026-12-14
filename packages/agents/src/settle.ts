/**
 * Step 9: settle due calls. For each open call past its horizon, ask the price
 * signer for CoinGecko's first price at or after the horizon. CoinGecko's
 * history moves in 5-minute steps and trails by a few minutes, so a call that
 * has no exit price yet is simply retried on the next tick.
 */
import type { SignedPrice } from "@tokay/arena-client";
import type { ArenaChain } from "./chain.js";

export interface ExitSigner {
  signAtHorizon(asset: string, horizon: number): Promise<SignedPrice>;
}

export interface SettleLog {
  t: number;
  agentId: number;
  seq: string;
  asset: string;
  outcome: "settled" | "waiting" | "error";
  detail: string;
  signature?: string;
}

export async function settleDue(chain: ArenaChain, signer: ExitSigner, agentIds: number[]): Promise<SettleLog[]> {
  const out: SettleLog[] = [];
  const t = Math.floor(Date.now() / 1000);
  for (const d of await chain.dueCalls(agentIds)) {
    const base = { t, agentId: d.agentId, seq: d.seq.toString(), asset: d.call.asset };
    try {
      const px = await signer.signAtHorizon(d.call.asset, Number(d.call.horizonTime));
      const signature = await chain.settle(d.agentId, d.seq, px);
      out.push({ ...base, outcome: "settled", detail: `exit $${(Number(px.attestation.price) / 1e8).toFixed(4)}`, signature });
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      out.push({ ...base, outcome: /No CoinGecko price/.test(msg) ? "waiting" : "error", detail: msg.slice(0, 200) });
    }
  }
  return out;
}
