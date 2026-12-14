/**
 * Solana side of the agents: commits through the arena program and settles
 * due calls. One operator wallet signs for every agent; the arena admin
 * registered each agent with that wallet as its operator.
 */
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  agentPda, callPda, commitCallIx, settleCallIx, sendWithPrice, decodeAgent, decodeCall, decodeArena, registerAgentIx,
  STATUS_OPEN, type AgentAccount, type CallAccount, type SignedPrice,
} from "@tokay/arena-client";
import type { ChainPort } from "./round.js";
import type { AgentConfig } from "./config.js";

export class ArenaChain implements ChainPort {
  constructor(readonly conn: Connection, readonly operator: Keypair, readonly arena: PublicKey) {}

  async now(): Promise<number> {
    const slot = await this.conn.getSlot("confirmed");
    const t = await this.conn.getBlockTime(slot);
    return t ?? Math.floor(Date.now() / 1000);
  }

  async agent(agentId: number): Promise<AgentAccount | null> {
    const info = await this.conn.getAccountInfo(agentPda(this.arena, agentId));
    return info ? decodeAgent(info.data) : null;
  }

  async openCalls(agentId: number): Promise<number> {
    const a = await this.agent(agentId);
    if (!a) throw new Error(`Agent ${agentId} is not registered`);
    return a.openCalls;
  }

  async callHorizons(agentId: number, asset: string): Promise<number[]> {
    return (await this.calls(agentId))
      .filter((c) => c.call.asset === asset)
      .map((c) => Number(c.call.horizonTime) - (Number(c.call.horizonTime) % 3600));
  }

  async commit(p: Parameters<ChainPort["commit"]>[0]) {
    const a = await this.agent(p.agentId);
    if (!a) throw new Error(`Agent ${p.agentId} is not registered`);
    if (!a.operator.equals(this.operator.publicKey)) throw new Error(`Agent ${p.agentId} has a different operator`);
    const ix = commitCallIx({
      operator: this.operator.publicKey, arena: this.arena, agentId: p.agentId, seq: a.nextSeq,
      asset: p.asset, direction: p.direction, sizeBps: p.sizeBps, horizonTime: p.horizon,
      backtestHash: p.backtestHash, reasonHash: p.reasonHash,
    });
    const signature = await sendWithPrice(this.conn, this.operator, p.price, ix, p.memo);
    return { signature, seq: a.nextSeq };
  }

  async calls(agentId: number): Promise<{ seq: bigint; call: CallAccount }[]> {
    const a = await this.agent(agentId);
    if (!a || a.nextSeq === 0n) return [];
    const agentKey = agentPda(this.arena, agentId);
    const keys = Array.from({ length: Number(a.nextSeq) }, (_, i) => callPda(agentKey, BigInt(i)));
    const out: { seq: bigint; call: CallAccount }[] = [];
    for (let i = 0; i < keys.length; i += 100) {
      const infos = await this.conn.getMultipleAccountsInfo(keys.slice(i, i + 100));
      infos.forEach((info, j) => { if (info) out.push({ seq: BigInt(i + j), call: decodeCall(info.data) }); });
    }
    return out;
  }

  async settle(agentId: number, seq: bigint, price: SignedPrice): Promise<string> {
    return sendWithPrice(this.conn, this.operator, price, settleCallIx({ settler: this.operator.publicKey, arena: this.arena, agentId, seq }));
  }

  /** Open calls whose horizon has passed. */
  async dueCalls(agentIds: number[]): Promise<{ agentId: number; seq: bigint; call: CallAccount }[]> {
    const now = await this.now();
    const out: { agentId: number; seq: bigint; call: CallAccount }[] = [];
    for (const id of agentIds) {
      for (const c of await this.calls(id)) {
        if (c.call.status === STATUS_OPEN && Number(c.call.horizonTime) <= now) out.push({ agentId: id, ...c });
      }
    }
    return out;
  }

  /**
   * Gives each roster agent its on-chain id, found by name. Agents not yet on
   * chain are registered when `admin` is given (it must be the arena admin),
   * with this chain's operator wallet as their operator.
   */
  async syncRoster(roster: AgentConfig[], admin?: Keypair): Promise<{ name: string; agentId: number; registered: string | null }[]> {
    const arenaInfo = await this.conn.getAccountInfo(this.arena);
    if (!arenaInfo) throw new Error("Arena account not found");
    let count = decodeArena(arenaInfo.data).agentCount;
    const byName = new Map<string, number>();
    for (let i = 0; i < count; i++) {
      const a = await this.agent(i);
      if (a && a.operator.equals(this.operator.publicKey) && !byName.has(a.name)) byName.set(a.name, i);
    }
    const out: { name: string; agentId: number; registered: string | null }[] = [];
    for (const cfg of roster) {
      let id = byName.get(cfg.name);
      let sig: string | null = null;
      if (id === undefined) {
        if (!admin) throw new Error(`Agent "${cfg.name}" is not registered and no admin key was given`);
        id = count;
        sig = await sendAndConfirmTransaction(this.conn, new Transaction().add(registerAgentIx({
          admin: admin.publicKey, agentId: id, operator: this.operator.publicKey, name: cfg.name, model: cfg.modelLabel,
        })), [admin], { commitment: "confirmed" });
        count++;
      }
      cfg.agentId = id;
      out.push({ name: cfg.name, agentId: id, registered: sig });
    }
    return out;
  }
}
