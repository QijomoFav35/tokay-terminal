/**
 * Restores an ORIGINAL research snapshot into a store, only after proving it is
 * the exact bytes that were committed on-chain. It never rebuilds a snapshot.
 *
 *   tsx scripts/restore-snapshot.ts <file> --call <call account> --data-dir <dir> [--dry-run]
 *   tsx scripts/restore-snapshot.ts <file> --call <call account> --archive proofs/snapshots
 *   tsx scripts/restore-snapshot.ts <file> --agent-pda <pubkey> --seq <n> --data-dir <dir> [--dry-run]
 *
 * Checks, all required:
 *   1. SHA-256 of the file bytes equals the hash in the file name;
 *   2. it equals backtestHash in the on-chain call account (read-only RPC read);
 *   3. after writing, a fresh store instance reads the bytes back intact.
 * Without --data-dir, or with --dry-run, nothing is written.
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";
import { callPda, decodeCall } from "@tokay/arena-client";
import { FileBacktestStore, putVerified, sha256Hex } from "@tokay/backtest";

function arg(name: string) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const file = process.argv[2];
  const agentPda = arg("--agent-pda");
  const seq = arg("--seq");
  const dataDir = arg("--data-dir");
  const archive = arg("--archive");
  const dry = process.argv.includes("--dry-run") || (!dataDir && !archive);
  const callArg = arg("--call");
  if (!file || (!callArg && (!agentPda || seq === undefined))) throw new Error("usage: restore-snapshot.ts <file> (--call <pubkey> | --agent-pda <pubkey> --seq <n>) --data-dir <dir> [--dry-run]");

  const bytes = await readFile(file, "utf8");
  const h = sha256Hex(bytes);
  const named = basename(file).replace(/\.json$/, "");
  console.log(`file sha256   ${h}`);
  if (h !== named) throw new Error(`hash ${h} does not match the file name ${named}`);

  const conn = new Connection(process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
  const pda = callArg ? new PublicKey(callArg) : callPda(new PublicKey(agentPda!), BigInt(seq!));
  const acct = await conn.getAccountInfo(pda);
  if (!acct) throw new Error(`call account ${pda.toBase58()} not found`);
  const onchain = Buffer.from(decodeCall(acct.data).backtestHash).toString("hex");
  console.log(`on-chain hash ${onchain}  (call ${pda.toBase58()})`);
  if (onchain !== h) throw new Error("the file is NOT the committed snapshot; refusing to restore");
  console.log("match: these are the original committed bytes");

  if (dry) {
    console.log("dry run: nothing written");
    return;
  }
  const dir = archive ?? `${dataDir}/backtests`;
  await putVerified(new FileBacktestStore(dir), { json: bytes, sha256: h } as never);
  const back = await new FileBacktestStore(dir).get(h);
  if (back !== bytes) throw new Error("read-back failed after restore");
  console.log(`restored and read back intact: ${dir}/${h}.json`);
}

main().catch((e) => {
  console.error(`restore refused: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
