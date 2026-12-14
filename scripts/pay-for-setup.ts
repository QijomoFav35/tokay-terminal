/**
 * An autonomous agent buying a Tokay setup with x402 (V2, exact scheme, USDC on
 * Solana devnet), using the official @x402/fetch and @x402/svm clients.
 *
 * The agent enforces its own spending authorization: it only accepts devnet
 * USDC requirements up to MAX_USDC per request, and refuses anything else.
 *
 *   PAYER_KEY=./payer.json BASE=https://tokay-terminal.onrender.com SYMBOL=ETH tsx scripts/pay-for-setup.ts
 *
 * PAYER_KEY is a JSON array of 64 numbers (solana-keygen format) holding devnet USDC.
 */
import { DEVNET_USDC_MINT, SOLANA_DEVNET_CAIP2 } from "@tokay/arena-client";
import { readFileSync } from "node:fs";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from "@x402/fetch";
import { registerExactSvmScheme } from "@x402/svm/exact/client";

const DEVNET = SOLANA_DEVNET_CAIP2;
const DEVNET_USDC = DEVNET_USDC_MINT;

async function main() {
  const base = process.env.BASE ?? "https://tokay-terminal.onrender.com";
  const symbol = process.env.SYMBOL ?? "ETH";
  const maxUnits = BigInt(Math.round(Number(process.env.MAX_USDC ?? "0.05") * 1e6)); // USDC has 6 decimals
  const secret = Uint8Array.from(JSON.parse(readFileSync(process.env.PAYER_KEY ?? "payer.json", "utf8")));
  const signer = await createKeyPairSignerFromBytes(secret);
  console.log(`agent wallet ${signer.address} · budget ${Number(maxUnits) / 1e6} USDC per request`);

  const client = new x402Client();
  registerExactSvmScheme(client, {
    signer,
    networks: [DEVNET],
    policies: [
      // Spending authorization: devnet USDC only, never above the budget.
      (_v, reqs) => reqs.filter((r) => r.network === DEVNET && r.asset === DEVNET_USDC && BigInt(r.amount) <= maxUnits),
    ],
  });
  const pay = wrapFetchWithPayment(fetch, client);

  const res = await pay(`${base}/api/v1/setups`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ symbol }),
  });
  const header = res.headers.get("payment-response");
  if (header) {
    const p = decodePaymentResponseHeader(header);
    console.log(`paid: success=${p.success} tx=${p.transaction} network=${p.network} payer=${p.payer ?? "?"}`);
  }
  const body = (await res.json()) as { receipt?: Record<string, unknown>; research?: Record<string, any>; error?: string };
  console.log(`HTTP ${res.status}`);
  if (!res.ok) {
    console.log(body.error ?? body);
    process.exit(1);
  }
  const r = body.research!;
  console.log(`receipt ${body.receipt?.receipt_id} · snapshot ${body.receipt?.snapshot_sha256}`);
  console.log(`${r.symbol} ${r.decision} @ ${r.reference_price}: ${r.analysis.summary}`);
  if (r.setup) {
    console.log(`entry ${r.setup.entry_low}-${r.setup.entry_high} stop ${r.setup.stop_loss} targets ${r.setup.targets.map((t: any) => `${t.price} (${t.netRR}R)`).join(", ")}`);
    console.log(`trigger: ${r.setup.trigger}`);
  }
  console.log(`audit: ${r.auditor.verdict}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
