/**
 * End-to-end check on devnet: a fresh wallet gets test USDC, buys a capped call on a
 * live price, waits for expiry, and anyone settles it on the live perp price at expiry.
 *
 *   npx tsx scripts/options-e2e.ts [--symbol NVDAx] [--seconds 90]
 *
 * The expiry here is short so the run finishes in minutes; the product sells 1h and 1d.
 * Volatility is a fixed 40% test input: this checks the chain flow, not the pricing.
 */
import { readFileSync } from "node:fs";
import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { HL_MAP } from "../packages/venues/src/index.js";
import { quote, capWidth } from "../packages/options/src/index.js";
import {
  ata, buyIx, createAtaIx, decodePosition, ed25519Ix, encodeQuote, encodeSettlePrice, mintToIx, poolPda, positionPda, settleIx, sign, toUsdcUnits,
} from "../packages/options/src/chain.js";
import { DEVNET } from "../packages/options/src/devnet.js";
import { PublicKey } from "@solana/web3.js";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SYMBOL = arg("symbol", "NVDAx");
const SECONDS = Number(arg("seconds", "90"));
const load = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function perpMark(symbol: string): Promise<number> {
  const coin = HL_MAP[symbol].coin;
  const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "allMids", dex: "xyz" }) });
  const mids = (await r.json()) as Record<string, string>;
  const v = Number(mids[coin]);
  if (!(v > 0)) throw new Error(`no mark for ${coin}`);
  return v;
}

async function main() {
  const c = new Connection(DEVNET.rpc, "confirmed");
  const admin = load("/root/.config/solana/id.json");
  const signer = load("/root/.tokay/price-signer.json");
  const faucet = load("/root/.tokay/test-usdc-authority.json");
  const mint = new PublicKey(DEVNET.testUsdcMint);
  const pool = poolPda();
  const buyer = Keypair.generate();
  const buyerToken = ata(buyer.publicKey, mint);

  // Faucet: a little SOL for fees and 1,000 test USDC.
  await sendAndConfirmTransaction(c, new Transaction().add(
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: buyer.publicKey, lamports: 0.05e9 }),
  ), [admin]);
  await sendAndConfirmTransaction(c, new Transaction().add(
    createAtaIx(faucet.publicKey, buyer.publicKey, mint),
    mintToIx(mint, buyerToken, faucet.publicKey, toUsdcUnits(1000)),
  ), [faucet]);
  console.log("buyer", buyer.publicKey.toBase58(), "test USDC", (await c.getTokenAccountBalance(buyerToken)).value.uiAmountString);

  const spot = await perpMark(SYMBOL);
  const now = Math.floor(Date.now() / 1000);
  const expiry = now + SECONDS;
  const strike = Math.round(spot * 100) / 100;
  const width = capWidth(strike);
  const size = 5;
  const q = quote({ side: "call", spot, strike, width, hoursToExpiry: SECONDS / 3600, vol: 0.4, size });
  const quoteId = BigInt(now) * 1000n + BigInt(Math.floor(Math.random() * 1000));
  const signedQuote = sign(encodeQuote({
    pool, asset: SYMBOL, side: "call", strikeUsd: strike, widthUsd: width, expiry, costUnits: toUsdcUnits(q.totalCost),
    validUntil: now + 30, buyer: buyer.publicKey, quoteId, maxPayoutUnits: toUsdcUnits(q.maxPayout),
  }), signer.secretKey);
  const buySig = await sendAndConfirmTransaction(c, new Transaction().add(ed25519Ix(signedQuote), buyIx({ buyer: buyer.publicKey, buyerToken, quoteId })), [buyer]);
  console.log(`bought ${size} ${SYMBOL} capped calls, strike ${strike}, cap ${width}, spot ${spot}: cost ${q.totalCost} max payout ${q.maxPayout}`);
  console.log("buy tx", buySig);

  const wait = (expiry - Math.floor(Date.now() / 1000) + 3) * 1000;
  console.log(`waiting ${Math.ceil(wait / 1000)} s for expiry`);
  await sleep(wait);
  const settlePx = await perpMark(SYMBOL);
  const settler = admin; // anyone can settle; the deploy wallet pays the fee here
  const signedPx = sign(encodeSettlePrice(pool, SYMBOL, settlePx, expiry), signer.secretKey);
  const position = positionPda(pool, quoteId);
  const settleSig = await sendAndConfirmTransaction(c, new Transaction().add(ed25519Ix(signedPx), settleIx({ position, buyerToken })), [settler]);
  const p = decodePosition(position, (await c.getAccountInfo(position))!.data);
  console.log("settle tx", settleSig);
  console.log(JSON.stringify({ position: position.toBase58(), status: p.status, settlePrice: p.settlePriceUsd, payout: p.payoutUsdc, cost: p.costUsdc, buyerBalance: (await c.getTokenAccountBalance(buyerToken)).value.uiAmountString }));
}

main().catch((e) => { console.error(e); process.exit(1); });
