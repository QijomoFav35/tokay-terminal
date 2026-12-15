/**
 * Client for the options program on devnet: addresses, signed messages, instructions
 * and account decoding. Instructions are built by hand from the program's layout so the
 * web app needs no extra dependencies.
 */
import { Buffer } from "buffer";
import { PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";

export const OPTIONS_PROGRAM_ID = new PublicKey("8N1ih8irEuAST5UX3StAA7HzucSdgHu5n9KHSwenWGJj");
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const ED25519_PROGRAM_ID = new PublicKey("Ed25519SigVerify111111111111111111111111111");

export const USDC_DECIMALS = 6;
export const PRICE_SCALE = 100_000_000; // USD x 10^8
export const SIDE = { call: 0, put: 1 } as const;
export const STATUS = ["open", "settled", "refunded"] as const;

/** Anchor discriminators: first 8 bytes of sha256("global:<instruction>") / sha256("account:<Account>"). Checked by a test. */
const DISC: Record<string, number[]> = {
  "global:init_pool": [116, 233, 199, 204, 115, 159, 171, 36],
  "global:fund_pool": [36, 57, 233, 176, 181, 20, 87, 159],
  "global:buy": [102, 6, 61, 18, 1, 218, 235, 234],
  "global:settle": [175, 42, 185, 87, 144, 131, 102, 212],
  "global:refund_unsettled": [24, 76, 163, 75, 241, 208, 12, 204],
  "account:Position": [170, 188, 143, 228, 122, 64, 247, 208],
};
export const disc = (kind: "global" | "account", name: string) => Buffer.from(DISC[`${kind}:${name}`]);

export const poolPda = (pid = OPTIONS_PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("pool")], pid)[0];
export const vaultPda = (pool: PublicKey, pid = OPTIONS_PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("vault"), pool.toBuffer()], pid)[0];
export const positionPda = (pool: PublicKey, quoteId: bigint, pid = OPTIONS_PROGRAM_ID) => {
  const id = Buffer.alloc(8); id.writeBigUInt64LE(quoteId);
  return PublicKey.findProgramAddressSync([Buffer.from("position"), pool.toBuffer(), id], pid)[0];
};
export const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];

export function asset16(symbol: string): Buffer {
  const b = Buffer.alloc(16); b.write(symbol.slice(0, 16), "ascii"); return b;
}
export const readAsset = (b: Uint8Array) => Buffer.from(b).toString("ascii").replace(/\0+$/, "");

export const toUsdcUnits = (usd: number) => BigInt(Math.round(usd * 10 ** USDC_DECIMALS));
export const toPriceUnits = (usd: number) => BigInt(Math.round(usd * PRICE_SCALE));

export interface QuoteTerms {
  pool: PublicKey;
  asset: string;
  side: "call" | "put";
  strikeUsd: number;
  widthUsd: number;
  expiry: number;
  costUnits: bigint;
  validUntil: number;
  buyer: PublicKey;
  quoteId: bigint;
  maxPayoutUnits: bigint;
}

export function encodeQuote(q: QuoteTerms): Buffer {
  const m = Buffer.alloc(145);
  m.write("TOKAYOQ1", 0, "ascii");
  q.pool.toBuffer().copy(m, 8);
  asset16(q.asset).copy(m, 40);
  m[56] = SIDE[q.side];
  m.writeBigUInt64LE(toPriceUnits(q.strikeUsd), 57);
  m.writeBigUInt64LE(toPriceUnits(q.widthUsd), 65);
  m.writeBigInt64LE(BigInt(q.expiry), 73);
  m.writeBigUInt64LE(q.costUnits, 81);
  m.writeBigInt64LE(BigInt(q.validUntil), 89);
  q.buyer.toBuffer().copy(m, 97);
  m.writeBigUInt64LE(q.quoteId, 129);
  m.writeBigUInt64LE(q.maxPayoutUnits, 137);
  return m;
}

export function encodeSettlePrice(pool: PublicKey, asset: string, priceUsd: number, priceTime: number): Buffer {
  const m = Buffer.alloc(72);
  m.write("TOKAYPX1", 0, "ascii");
  pool.toBuffer().copy(m, 8);
  asset16(asset).copy(m, 40);
  m.writeBigUInt64LE(toPriceUnits(priceUsd), 56);
  m.writeBigInt64LE(BigInt(priceTime), 64);
  return m;
}

export interface Signed { message: Buffer; signature: Buffer; signer: Buffer }

export const sign = (message: Buffer, secretKey: Uint8Array): Signed => ({
  message,
  signature: Buffer.from(nacl.sign.detached(message, secretKey)),
  signer: Buffer.from(secretKey.subarray(32, 64)),
});

/** Ed25519 precompile instruction with signature, key and message all inside it. */
export function ed25519Ix(s: Signed): TransactionInstruction {
  const sigOff = 16, pkOff = 80, msgOff = 112;
  const d = Buffer.alloc(msgOff + s.message.length);
  d[0] = 1; d[1] = 0;
  [sigOff, 0xffff, pkOff, 0xffff, msgOff, s.message.length, 0xffff].forEach((v, i) => d.writeUInt16LE(v, 2 + i * 2));
  s.signature.copy(d, sigOff); s.signer.copy(d, pkOff); s.message.copy(d, msgOff);
  return new TransactionInstruction({ programId: ED25519_PROGRAM_ID, keys: [], data: d });
}

const m = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean) => ({ pubkey, isSigner, isWritable });

export function initPoolIx(p: { authority: PublicKey; mint: PublicKey; priceSigner: PublicKey; limits: [number, number, number] }) {
  const pool = poolPda(), vault = vaultPda(pool);
  const data = Buffer.alloc(8 + 32 + 6);
  disc("global", "init_pool").copy(data, 0);
  p.priceSigner.toBuffer().copy(data, 8);
  p.limits.forEach((v, i) => data.writeUInt16LE(v, 40 + i * 2));
  return new TransactionInstruction({ programId: OPTIONS_PROGRAM_ID, data, keys: [
    m(p.authority, true, true), m(pool, false, true), m(p.mint, false, false), m(vault, false, true),
    m(TOKEN_PROGRAM_ID, false, false), m(SystemProgram.programId, false, false),
  ] });
}

export function fundPoolIx(p: { authority: PublicKey; authorityToken: PublicKey; amount: bigint }) {
  const pool = poolPda();
  const data = Buffer.alloc(16); disc("global", "fund_pool").copy(data, 0); data.writeBigUInt64LE(p.amount, 8);
  return new TransactionInstruction({ programId: OPTIONS_PROGRAM_ID, data, keys: [
    m(p.authority, true, false), m(pool, false, false), m(vaultPda(pool), false, true), m(p.authorityToken, false, true), m(TOKEN_PROGRAM_ID, false, false),
  ] });
}

export function buyIx(p: { buyer: PublicKey; buyerToken: PublicKey; quoteId: bigint }) {
  const pool = poolPda();
  const data = Buffer.alloc(16); disc("global", "buy").copy(data, 0); data.writeBigUInt64LE(p.quoteId, 8);
  return new TransactionInstruction({ programId: OPTIONS_PROGRAM_ID, data, keys: [
    m(p.buyer, true, true), m(pool, false, true), m(vaultPda(pool), false, true), m(p.buyerToken, false, true),
    m(positionPda(pool, p.quoteId), false, true), m(SYSVAR_INSTRUCTIONS_PUBKEY, false, false),
    m(TOKEN_PROGRAM_ID, false, false), m(SystemProgram.programId, false, false),
  ] });
}

export function settleIx(p: { position: PublicKey; buyerToken: PublicKey; refund?: boolean }) {
  const pool = poolPda();
  return new TransactionInstruction({ programId: OPTIONS_PROGRAM_ID, data: Buffer.from(disc("global", p.refund ? "refund_unsettled" : "settle")), keys: [
    m(pool, false, true), m(vaultPda(pool), false, true), m(p.position, false, true), m(p.buyerToken, false, true),
    m(SYSVAR_INSTRUCTIONS_PUBKEY, false, false), m(TOKEN_PROGRAM_ID, false, false),
  ] });
}

/** Creates the owner's associated token account if it does not exist (idempotent). */
export function createAtaIx(payer: PublicKey, owner: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({ programId: ASSOCIATED_TOKEN_PROGRAM_ID, data: Buffer.from([1]), keys: [
    m(payer, true, true), m(ata(owner, mint), false, true), m(owner, false, false), m(mint, false, false),
    m(SystemProgram.programId, false, false), m(TOKEN_PROGRAM_ID, false, false),
  ] });
}

export function mintToIx(mint: PublicKey, dest: PublicKey, authority: PublicKey, amount: bigint) {
  const data = Buffer.alloc(9); data[0] = 7; data.writeBigUInt64LE(amount, 1);
  return new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, data, keys: [m(mint, false, true), m(dest, false, true), m(authority, true, false)] });
}

export function initMintIx(mint: PublicKey, authority: PublicKey, decimals = USDC_DECIMALS) {
  const data = Buffer.alloc(67); data[0] = 20; data[1] = decimals; authority.toBuffer().copy(data, 2); data[34] = 0;
  return new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, data, keys: [m(mint, false, true)] });
}

export interface PositionAccount {
  address: PublicKey; pool: PublicKey; buyer: PublicKey; quoteId: bigint; asset: string; side: "call" | "put";
  strikeUsd: number; widthUsd: number; expiry: number; costUsdc: number; maxPayoutUsdc: number; openedAt: number;
  status: (typeof STATUS)[number]; settlePriceUsd: number; payoutUsdc: number;
}

export const POSITION_DISCRIMINATOR = disc("account", "Position");
export const POSITION_SIZE = 8 + 32 + 32 + 8 + 16 + 1 + 8 + 8 + 8 + 8 + 8 + 8 + 1 + 8 + 8 + 1;

export function decodePosition(address: PublicKey, d: Buffer): PositionAccount {
  if (!d.subarray(0, 8).equals(POSITION_DISCRIMINATOR)) throw new Error("not a position account");
  let o = 8;
  const pk = () => { const v = new PublicKey(d.subarray(o, o + 32)); o += 32; return v; };
  const u64 = () => { const v = d.readBigUInt64LE(o); o += 8; return v; };
  const i64 = () => { const v = d.readBigInt64LE(o); o += 8; return Number(v); };
  const u8 = () => d[o++];
  const pool = pk(), buyer = pk(), quoteId = u64();
  const asset = readAsset(d.subarray(o, o + 16)); o += 16;
  const side = u8() === 0 ? "call" : "put";
  const strike = u64(), width = u64(), expiry = i64(), cost = u64(), maxPayout = u64(), openedAt = i64();
  const status = STATUS[u8()] ?? "open";
  const settle = u64(), payout = u64();
  const usdc = (v: bigint) => Number(v) / 10 ** USDC_DECIMALS, px = (v: bigint) => Number(v) / PRICE_SCALE;
  return { address, pool, buyer, quoteId, asset, side, strikeUsd: px(strike), widthUsd: px(width), expiry, costUsdc: usdc(cost),
    maxPayoutUsdc: usdc(maxPayout), openedAt, status, settlePriceUsd: px(settle), payoutUsdc: usdc(payout) };
}
