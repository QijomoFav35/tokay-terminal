/**
 * End-to-end arena run: init arena, register an agent, commit one call with a
 * signed entry price, wait for the horizon, settle with a signed exit price,
 * then read the accounts back and check every field. Prints PASS/FAIL lines.
 *
 *   PRICE_MODE=mock      fixed prices, for a local validator (no API key needed)
 *   PRICE_MODE=coingecko real CoinGecko prices (needs COINGECKO_PRO_API_KEY)
 *
 * Env: SOLANA_RPC_URL (default http://127.0.0.1:8899), WALLET (keypair JSON path,
 * default ~/.config/solana/id.json), PRICE_SIGNER_SECRET (JSON array of 64 bytes;
 * a throwaway key is generated in mock mode), ASSET (default NVDAx),
 * HORIZON_SECS (default 75).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";
import {
  arenaPda, agentPda, callPda, initArenaIx, registerAgentIx, commitCallIx, settleCallIx,
  sendWithPrice, decodeArena, decodeAgent, decodeCall, solscanTx, fromPriceUnits,
  DIRECTION_LONG, STATUS_SETTLED,
} from "../packages/arena-client/src/index.ts";
import { CoinGeckoPriceSource, PriceSigner, type PriceSource, type PricePoint } from "../packages/arena-client/src/signer.ts";

const rpc = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
const mode = process.env.PRICE_MODE ?? "mock";
const asset = process.env.ASSET ?? "NVDAx";
const horizonSecs = Number(process.env.HORIZON_SECS ?? 75);
const cluster = rpc.includes("devnet") ? "devnet" : rpc.includes("mainnet") ? "mainnet" : "local";

let failed = false;
function check(ok: boolean, label: string, detail = "") {
  console.log(`[${ok ? "PASS" : "FAIL"}] ${label}${detail ? ` | ${detail}` : ""}`);
  if (!ok) failed = true;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const link = (sig: string) => (cluster === "local" ? sig : solscanTx(sig, cluster as "devnet" | "mainnet"));

class MockSource implements PriceSource {
  async latest(): Promise<PricePoint> {
    return { usd: 180.25, time: Math.floor(Date.now() / 1000), endpoint: "mock" };
  }
  async atOrAfter(_a: string, t: number): Promise<PricePoint> {
    return { usd: 183.855, time: t, endpoint: "mock" }; // +2.00%
  }
}

/** CoinGecko history moves in ~5 minute steps; poll until a point at/after t exists. */
async function signExitWhenAvailable(signer: PriceSigner, asset: string, t: number) {
  const deadline = Date.now() + 16 * 60_000;
  for (;;) {
    try {
      return await signer.signAtHorizon(asset, t);
    } catch (e) {
      if (!/No CoinGecko price/.test(String(e)) || Date.now() > deadline) throw e;
      console.log(`  waiting for CoinGecko's first price at or after ${t}...`);
      await sleep(30_000);
    }
  }
}

async function chainTime(conn: Connection): Promise<number> {
  const slot = await conn.getSlot("confirmed");
  return (await conn.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
}

async function main() {
  const conn = new Connection(rpc, "confirmed");
  const walletPath = process.env.WALLET ?? `${homedir()}/.config/solana/id.json`;
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(walletPath, "utf8"))));
  const signerSecret = process.env.PRICE_SIGNER_SECRET
    ? Uint8Array.from(JSON.parse(process.env.PRICE_SIGNER_SECRET))
    : mode === "mock" ? nacl.sign.keyPair.fromSeed(createHash("sha256").update("tokay-local-mock-signer").digest()).secretKey : (() => { throw new Error("PRICE_SIGNER_SECRET is required with real prices"); })();

  const arena = arenaPda(admin.publicKey);
  const source: PriceSource = mode === "mock" ? new MockSource() : new CoinGeckoPriceSource({ apiKey: process.env.COINGECKO_PRO_API_KEY ?? "" });
  const signer = new PriceSigner(signerSecret, source, arena);
  console.log(`cluster=${cluster} admin=${admin.publicKey.toBase58()} arena=${arena.toBase58()} priceSigner=${signer.publicKey.toBase58()}`);

  // 1. arena
  let arenaInfo = await conn.getAccountInfo(arena);
  if (!arenaInfo) {
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(initArenaIx(admin.publicKey, signer.publicKey)), [admin]);
    console.log(`init_arena ${link(sig)}`);
    arenaInfo = await conn.getAccountInfo(arena);
  }
  const ar = decodeArena(arenaInfo!.data);
  check(ar.priceSigner.equals(signer.publicKey), "Arena stores this price signer", ar.priceSigner.toBase58());

  // 2. agent (the admin wallet is the operator for this check)
  let agentId = ar.agentCount;
  for (let i = 0; i < ar.agentCount; i++) {
    const a = decodeAgent((await conn.getAccountInfo(agentPda(arena, i)))!.data);
    if (a.operator.equals(admin.publicKey) && a.name === "e2e-check") agentId = i;
  }
  if (agentId === ar.agentCount) {
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(
      registerAgentIx({ admin: admin.publicKey, agentId, operator: admin.publicKey, name: "e2e-check", model: "none" }),
    ), [admin]);
    console.log(`register_agent ${link(sig)}`);
  }
  const agentKey = agentPda(arena, agentId);
  const before = decodeAgent((await conn.getAccountInfo(agentKey))!.data);
  check(before.name === "e2e-check" && before.operator.equals(admin.publicKey), "Agent registered", `id=${agentId}`);

  // 2b. settle calls left open by earlier runs (what the scheduler does)
  for (let q = 0n; q < before.nextSeq; q++) {
    const old = decodeCall((await conn.getAccountInfo(callPda(agentKey, q)))!.data);
    if (old.status === STATUS_SETTLED || Number(old.horizonTime) > (await chainTime(conn))) continue;
    try {
      const px = await signExitWhenAvailable(signer, old.asset, Number(old.horizonTime));
      const sig = await sendWithPrice(conn, admin, px, settleCallIx({ settler: admin.publicKey, arena, agentId, seq: q }));
      console.log(`settled leftover call #${q} ${link(sig)}`);
    } catch (e) {
      console.log(`leftover call #${q} not settled: ${String(e).split("\n")[0].slice(0, 120)}`);
    }
  }
  const startAgent = decodeAgent((await conn.getAccountInfo(agentKey))!.data);

  // 3. commit
  const entry = await signer.signLatest(asset);
  const now = await chainTime(conn);
  // Block time can trail the clock sysvar; keep a margin over the program's 60 s minimum.
  const horizon = Math.max(now, Math.floor(Date.now() / 1000)) + Math.max(horizonSecs, 60) + 15;
  const backtestJson = JSON.stringify({ setup: "e2e", asset, note: "end-to-end check" });
  const backtestHash = createHash("sha256").update(backtestJson).digest();
  const reasonHash = createHash("sha256").update("e2e check: long").digest();
  const seq = startAgent.nextSeq;
  const commitSig = await sendWithPrice(conn, admin, entry, commitCallIx({
    operator: admin.publicKey, arena, agentId, seq, asset, direction: DIRECTION_LONG, sizeBps: 500,
    horizonTime: horizon, backtestHash, reasonHash,
  }));
  console.log(`commit_call ${link(commitSig)}`);
  const callKey = callPda(agentKey, seq);
  const c1 = decodeCall((await conn.getAccountInfo(callKey))!.data);
  check(c1.entryPrice === entry.attestation.price, "Entry price stored as signed", `$${fromPriceUnits(c1.entryPrice)} @ ${c1.entryPriceTime}`);
  check(Buffer.from(c1.backtestHash).equals(backtestHash), "Backtest hash stored", backtestHash.toString("hex").slice(0, 16));
  check(Math.abs(Number(c1.commitTime) - now) <= 30, "Commit time from Solana's clock", `${c1.commitTime}`);

  // 4. early settle must be refused
  try {
    // A valid, fresh signed price: the refusal must come from the horizon check.
    await sendWithPrice(conn, admin, entry, settleCallIx({ settler: admin.publicKey, arena, agentId, seq }));
    check(false, "Early settle refused", "it went through");
  } catch (e) {
    check(/HorizonNotReached|0x1780/i.test(String(e) + JSON.stringify((e as { logs?: string[] }).logs ?? [])), "Early settle refused", String(e).split("\n")[0].slice(0, 120));
  }

  // 5. wait for horizon, settle
  for (;;) {
    const t = await chainTime(conn);
    if (t >= horizon + 2) break;
    await sleep(Math.min(10_000, (horizon + 2 - t) * 1000));
  }
  const exit = await signExitWhenAvailable(signer, asset, horizon);
  const settleSig = await sendWithPrice(conn, admin, exit, settleCallIx({ settler: admin.publicKey, arena, agentId, seq }));
  console.log(`settle_call ${link(settleSig)}`);

  const c2 = decodeCall((await conn.getAccountInfo(callKey))!.data);
  const expected = ((exit.attestation.price - entry.attestation.price) * 10_000n) / entry.attestation.price;
  check(c2.status === STATUS_SETTLED, "Call settled");
  check(c2.returnBps === expected, "Return computed on-chain", `${c2.returnBps} bps (expected ${expected})`);
  const after = decodeAgent((await conn.getAccountInfo(agentKey))!.data);
  check(after.settled === startAgent.settled + 1n, "Agent settled count +1", `${after.settled}`);
  check(after.sumReturnBps === startAgent.sumReturnBps + expected, "Agent return total updated", `${after.sumReturnBps}`);

  // 6. double settle must be refused
  try {
    await sendWithPrice(conn, admin, exit, settleCallIx({ settler: admin.publicKey, arena, agentId, seq }));
    check(false, "Double settle refused", "it went through");
  } catch {
    check(true, "Double settle refused");
  }

  console.log("signer log:", JSON.stringify(signer.log));
  console.log(failed ? "E2E FAILED" : "E2E PASSED");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("E2E ERROR", e);
  process.exit(1);
});
