/**
 * The terminal's research desk. It researches every market, keeps the latest
 * result per symbol for the terminal and the API, and seals each actionable
 * long or short on-chain through the "Tokay Research" agent: the call carries
 * the SHA-256 of the full research snapshot (levels, indicators, auditor
 * findings), so the published setup can never be changed after the fact.
 */
import { createHash } from "node:crypto";
import { canonicalJson, type BacktestStore } from "@tokay/backtest";
import { analyze, MARKETS, CoinGeckoEvidence, type Research } from "@tokay/research";
import type { SignedPrice } from "@tokay/arena-client";
import type { ArenaChain } from "./chain.js";

export interface SealLog {
  t: number;
  symbol: string;
  outcome: "sealed" | "skipped" | "error";
  detail: string;
  signature?: string;
  snapshotSha256?: string;
}

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export class ResearchDesk {
  readonly latest = new Map<string, Research>();
  readonly sealLogs: SealLog[] = [];
  lastScan = 0;

  constructor(
    private evidence: CoinGeckoEvidence,
    private chain: ArenaChain,
    private signer: { signLatest(asset: string): Promise<SignedPrice> },
    private store: BacktestStore,
  ) {}

  /** Research one market now (cached results are refreshed by scan()). */
  async research(symbol: string): Promise<Research> {
    const m = MARKETS.find((x) => x.symbol.toLowerCase() === symbol.toLowerCase());
    if (!m) throw new Error(`Unknown market ${symbol}`);
    const r = analyze(await this.evidence.evidence(m));
    this.latest.set(m.symbol, r);
    await this.saveSnapshot(r);
    return r;
  }

  /** Stores the canonical snapshot under its SHA-256 and returns the hash. */
  async saveSnapshot(r: Research): Promise<string> {
    const json = canonicalJson(JSON.parse(JSON.stringify(r)));
    const h = sha(json);
    await this.store.put({ json, sha256: h, result: r } as never);
    return h;
  }

  async scan(): Promise<Research[]> {
    const out: Research[] = [];
    for (let i = 0; i < MARKETS.length; i += 4) {
      const batch = await Promise.all(
        MARKETS.slice(i, i + 4).map(async (m) => {
          try {
            return await this.research(m.symbol);
          } catch {
            return null;
          }
        }),
      );
      out.push(...(batch.filter(Boolean) as Research[]));
    }
    this.lastScan = Math.floor(Date.now() / 1000);
    return out;
  }

  /** Seals actionable setups for the research agent; one open sealed setup per market. */
  async seal(results: Research[], agentId: number, maxOpen: number): Promise<SealLog[]> {
    const logs: SealLog[] = [];
    const t = Math.floor(Date.now() / 1000);
    const agent = await this.chain.agent(agentId);
    if (!agent) return [{ t, symbol: "*", outcome: "error", detail: "Tokay Research is not registered" }];
    let open = agent.openCalls;
    const calls = await this.chain.calls(agentId);
    for (const r of results) {
      if ((r.decision !== "long" && r.decision !== "short") || !r.setup || r.auditor.verdict === "rejected") continue;
      if (calls.some((c) => c.call.status === 0 && c.call.asset === r.symbol)) continue; // already sealed and open
      if (open >= maxOpen) {
        logs.push({ t, symbol: r.symbol, outcome: "skipped", detail: `${open} sealed setups already open` });
        continue;
      }
      try {
        const price = await this.signer.signLatest(r.symbol);
        const now = await this.chain.now();
        if (Math.abs(now - price.attestation.priceTime) > 90) {
          logs.push({ t, symbol: r.symbol, outcome: "skipped", detail: "CoinGecko price too old to seal" });
          continue;
        }
        const h = await this.saveSnapshot(r);
        const s = r.setup;
        const reason = `${r.decision.toUpperCase()} ${r.symbol} entry ${s.entry_low}-${s.entry_high} stop ${s.stop_loss} targets ${s.targets.map((x) => x.price).join("/")} best ${Math.max(...s.targets.map((x) => x.netRR))}R`.slice(0, 200);
        const memo = `tokay:v1 bt=${h} setup=research asset=${r.symbol} range=${r.as_of_unix}-${s.expires_unix} reason=${reason}`;
        const { signature } = await this.chain.commit({
          agentId, asset: r.symbol, direction: r.decision === "long" ? 0 : 1, sizeBps: 500, horizon: s.expires_unix,
          backtestHash: Buffer.from(h, "hex"), reasonHash: createHash("sha256").update(reason, "utf8").digest(), price, memo,
        });
        open++;
        logs.push({ t, symbol: r.symbol, outcome: "sealed", detail: reason, signature, snapshotSha256: h });
      } catch (e) {
        logs.push({ t, symbol: r.symbol, outcome: "error", detail: String(e instanceof Error ? e.message : e).slice(0, 200) });
      }
    }
    this.sealLogs.push(...logs);
    if (this.sealLogs.length > 500) this.sealLogs.splice(0, this.sealLogs.length - 500);
    return logs;
  }
}
