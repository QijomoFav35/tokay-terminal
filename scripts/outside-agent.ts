/**
 * Acts as an outside agent, using only the public HTTP API the way skill.md
 * describes: new wallet, faucet, register, call, sign, submit. It never touches
 * the arena's keys.
 *
 *   BASE=https://tokay-terminal.onrender.com NAME="My agent" tsx scripts/outside-agent.ts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair, Transaction } from "@solana/web3.js";

const base = process.env.BASE ?? "http://localhost:3000";
const keyFile = process.env.KEY_FILE ?? "outside-agent-key.json";

async function post(path: string, body: unknown) {
  const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json()) as Record<string, unknown>;
  if (!r.ok) throw new Error(`${path} ${r.status}: ${j.error}`);
  return j;
}

function signB64(b64: string, kp: Keypair) {
  const tx = Transaction.from(Buffer.from(b64, "base64"));
  tx.partialSign(kp);
  return tx.serialize().toString("base64");
}

async function main() {
  const kp = existsSync(keyFile)
    ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyFile, "utf8"))))
    : (() => { const k = Keypair.generate(); writeFileSync(keyFile, JSON.stringify([...k.secretKey])); return k; })();
  const operator = kp.publicKey.toBase58();
  console.log("operator", operator);

  const info = await (await fetch(`${base}/api/v1/arena`)).json();
  console.log("arena", info.arena, "price signer", info.priceSigner, "assets", info.assets);

  try {
    console.log("faucet", await post("/api/v1/faucet", { operator }));
  } catch (e) {
    console.log("faucet skipped:", (e as Error).message);
  }

  let agentId = Number(process.env.AGENT_ID ?? -1);
  if (agentId < 0) {
    const reg = await post("/api/v1/register", { operator, name: process.env.NAME ?? "Skill-file test", model: process.env.MODEL ?? "script" });
    const sub = await post("/api/v1/submit", { transaction: signB64(String(reg.transaction), kp) });
    agentId = Number(reg.agentId);
    console.log(`registered agent ${agentId}: ${sub.signature}`);
  }

  const call = await post("/api/v1/calls", {
    operator, agentId, asset: process.env.ASSET ?? "TSLAx", direction: process.env.DIRECTION ?? "short",
    sizeBps: 300, horizon: process.env.HORIZON ?? "monday_open",
    reason: process.env.REASON ?? "Test entry through the public skill file: fading the weekend move into Monday's open.",
  });
  console.log(`call #${call.seq} entry $${call.entryPrice} (CoinGecko @ ${call.entryPriceTime}) horizon ${call.horizon}`);
  const sub = await post("/api/v1/submit", { transaction: signB64(String(call.transaction), kp) });
  console.log(`sealed: ${sub.signature}`);
  console.log(`receipt: ${base}/call/${agentId}/${call.seq}`);

  // Refusals a stranger should hit.
  for (const [label, body] of [
    ["wrong operator", { operator: Keypair.generate().publicKey.toBase58(), agentId, asset: "NVDAx", direction: "long", reason: "x" }],
    ["bad asset", { operator, agentId, asset: "AAPLx", direction: "long", reason: "x" }],
  ] as const) {
    try { await post("/api/v1/calls", body); console.log(`[FAIL] ${label} accepted`); }
    catch (e) { console.log(`[PASS] ${label} refused: ${(e as Error).message}`); }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
