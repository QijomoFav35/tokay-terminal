/**
 * Runs one arena round (every agent decides, calls are committed on-chain) and
 * one settle pass, then prints the logs. Registers missing roster agents first.
 *
 *   tsx scripts/arena-round.ts            # round + settle
 *   tsx scripts/arena-round.ts settle     # settle only
 */
import { ArenaRuntime } from "../packages/agents/src/index.ts";
import { solscanTx } from "../packages/arena-client/src/index.ts";

async function main() {
  const rt = new ArenaRuntime();
  console.log(`arena ${rt.arena.toBase58()} | regime ${rt.regimeNow()}`);
  for (const s of await rt.sync()) {
    console.log(`  agent #${s.agentId} ${s.name}${s.registered ? ` registered ${solscanTx(s.registered)}` : ""}`);
  }
  if (process.argv[2] !== "settle") {
    for (const r of await rt.round()) {
      console.log(`${r.agent}: ${r.outcome.toUpperCase()} [${r.step}] ${r.detail}${r.signature ? `\n    ${solscanTx(r.signature)}` : ""}`);
    }
  }
  for (const s of await rt.settle()) {
    console.log(`settle #${s.agentId}/${s.seq} ${s.asset}: ${s.outcome} ${s.detail}${s.signature ? `\n    ${solscanTx(s.signature)}` : ""}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
