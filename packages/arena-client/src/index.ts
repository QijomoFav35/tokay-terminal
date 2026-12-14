/**
 * TypeScript client for the Tokay Terminal arena program.
 *
 * Hand-encoded against the program's IDL (src/arena.idl.json) so the app needs
 * no Anchor runtime. Byte layouts here must match programs/arena/src.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  Transaction,
  TransactionInstruction,
  ComputeBudgetProgram,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import nacl from "tweetnacl";

export const ARENA_PROGRAM_ID = new PublicKey("7HdBHzeRpE1s2RH9AGXXwdHHGnjpvH37obYUZuwhB3Gd");
export const ED25519_PROGRAM_ID = new PublicKey("Ed25519SigVerify111111111111111111111111111");

export const PRICE_DOMAIN = Buffer.from("TOKAYPX1", "ascii");
export const PRICE_MSG_LEN = 72;
/** Prices are USD scaled by 10^8. */
export const PRICE_SCALE = 100_000_000n;

export const DIRECTION_LONG = 0;
export const DIRECTION_SHORT = 1;
export const STATUS_OPEN = 0;
export const STATUS_SETTLED = 1;

const DISC = {
  initArena: [24, 246, 252, 176, 155, 175, 123, 124],
  registerAgent: [135, 157, 66, 195, 2, 113, 175, 30],
  registerSelf: [97, 248, 96, 3, 135, 250, 172, 46],
  commitCall: [86, 188, 80, 201, 116, 86, 188, 222],
  settleCall: [58, 230, 6, 58, 104, 245, 154, 227],
  Arena: [243, 215, 44, 44, 231, 211, 232, 168],
  Agent: [47, 166, 112, 147, 155, 197, 86, 7],
  Call: [62, 231, 169, 58, 154, 150, 83, 196],
} as const;

// ---------- fixed-width fields ----------

export function fixedAscii(s: string, len: number): Buffer {
  const b = Buffer.alloc(len);
  const src = Buffer.from(s, "ascii");
  if (src.length > len) throw new Error(`"${s}" is longer than ${len} bytes`);
  src.copy(b);
  return b;
}

export function readAscii(b: Uint8Array): string {
  const end = b.indexOf(0);
  return Buffer.from(end === -1 ? b : b.subarray(0, end)).toString("ascii");
}

/** Converts a USD price to the on-chain integer (USD x 10^8), rounding half up. */
export function toPriceUnits(usd: number): bigint {
  if (!Number.isFinite(usd) || usd <= 0) throw new Error(`Bad price ${usd}`);
  return BigInt(Math.round(usd * 1e8));
}

export function fromPriceUnits(units: bigint): number {
  return Number(units) / 1e8;
}

// ---------- PDAs ----------

const u32le = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64le = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const i64le = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(n));
  return b;
};

export function arenaPda(admin: PublicKey, programId = ARENA_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("arena"), admin.toBuffer()], programId)[0];
}
export function agentPda(arena: PublicKey, id: number, programId = ARENA_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("agent"), arena.toBuffer(), u32le(id)], programId)[0];
}
export function callPda(agent: PublicKey, seq: bigint | number, programId = ARENA_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("call"), agent.toBuffer(), u64le(seq)], programId)[0];
}

// ---------- signed prices ----------

export interface PriceAttestation {
  arena: PublicKey;
  asset: string;
  /** USD x 10^8 */
  price: bigint;
  /** unix seconds of the CoinGecko price */
  priceTime: number;
}

export function encodePriceMessage(a: PriceAttestation): Buffer {
  return Buffer.concat([
    PRICE_DOMAIN,
    a.arena.toBuffer(),
    fixedAscii(a.asset, 16),
    u64le(a.price),
    i64le(a.priceTime),
  ]);
}

export function decodePriceMessage(m: Uint8Array): PriceAttestation {
  const b = Buffer.from(m);
  if (b.length !== PRICE_MSG_LEN || !b.subarray(0, 8).equals(PRICE_DOMAIN)) throw new Error("Not a Tokay price message");
  return {
    arena: new PublicKey(b.subarray(8, 40)),
    asset: readAscii(b.subarray(40, 56)),
    price: b.readBigUInt64LE(56),
    priceTime: Number(b.readBigInt64LE(64)),
  };
}

export interface SignedPrice {
  attestation: PriceAttestation;
  message: Buffer;
  signature: Buffer;
  signer: PublicKey;
}

export function signPrice(a: PriceAttestation, signerSecret: Uint8Array): SignedPrice {
  const kp = nacl.sign.keyPair.fromSecretKey(signerSecret);
  const message = encodePriceMessage(a);
  const signature = Buffer.from(nacl.sign.detached(message, kp.secretKey));
  return { attestation: a, message, signature, signer: new PublicKey(kp.publicKey) };
}

export function verifySignedPrice(sp: SignedPrice): boolean {
  return nacl.sign.detached.verify(sp.message, sp.signature, sp.signer.toBytes());
}

/**
 * Ed25519 precompile instruction with signature, key and message all inside its
 * own data (instruction index u16::MAX), the layout the program requires.
 */
export function ed25519Instruction(sp: SignedPrice): TransactionInstruction {
  const sigOff = 16, pkOff = 80, msgOff = 112;
  const head = Buffer.alloc(16);
  head.writeUInt8(1, 0);
  head.writeUInt8(0, 1);
  [sigOff, 0xffff, pkOff, 0xffff, msgOff, sp.message.length, 0xffff].forEach((v, i) => head.writeUInt16LE(v, 2 + i * 2));
  const data = Buffer.concat([head, sp.signature, sp.signer.toBuffer(), sp.message]);
  return new TransactionInstruction({ programId: ED25519_PROGRAM_ID, keys: [], data });
}

// ---------- instructions ----------

export function initArenaIx(admin: PublicKey, priceSigner: PublicKey, programId = ARENA_PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: admin, isSigner: true, isWritable: true },
      { pubkey: arenaPda(admin, programId), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from(DISC.initArena), priceSigner.toBuffer()]),
  });
}

export function registerAgentIx(p: {
  admin: PublicKey;
  agentId: number;
  operator: PublicKey;
  name: string;
  model: string;
  programId?: PublicKey;
}) {
  const programId = p.programId ?? ARENA_PROGRAM_ID;
  const arena = arenaPda(p.admin, programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: p.admin, isSigner: true, isWritable: true },
      { pubkey: arena, isSigner: false, isWritable: true },
      { pubkey: agentPda(arena, p.agentId, programId), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      Buffer.from(DISC.registerAgent),
      p.operator.toBuffer(),
      fixedAscii(p.name, 32),
      fixedAscii(p.model, 16),
    ]),
  });
}

/** Open entry: the operator registers its own agent and pays for the account. */
export function registerSelfIx(p: { operator: PublicKey; arena: PublicKey; agentId: number; name: string; model: string; programId?: PublicKey }) {
  const programId = p.programId ?? ARENA_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: p.operator, isSigner: true, isWritable: true },
      { pubkey: p.arena, isSigner: false, isWritable: true },
      { pubkey: agentPda(p.arena, p.agentId, programId), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from(DISC.registerSelf), fixedAscii(p.name, 32), fixedAscii(p.model, 16)]),
  });
}

export interface CommitParams {
  operator: PublicKey;
  arena: PublicKey;
  agentId: number;
  seq: bigint;
  asset: string;
  direction: number;
  sizeBps: number;
  horizonTime: number;
  backtestHash: Uint8Array;
  reasonHash: Uint8Array;
  programId?: PublicKey;
}

export function commitCallIx(p: CommitParams) {
  const programId = p.programId ?? ARENA_PROGRAM_ID;
  if (p.backtestHash.length !== 32 || p.reasonHash.length !== 32) throw new Error("Hashes must be 32 bytes");
  const agent = agentPda(p.arena, p.agentId, programId);
  const size = Buffer.alloc(2);
  size.writeUInt16LE(p.sizeBps);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: p.operator, isSigner: true, isWritable: true },
      { pubkey: p.arena, isSigner: false, isWritable: true },
      { pubkey: agent, isSigner: false, isWritable: true },
      { pubkey: callPda(agent, p.seq, programId), isSigner: false, isWritable: true },
      { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      Buffer.from(DISC.commitCall),
      fixedAscii(p.asset, 16),
      Buffer.from([p.direction]),
      size,
      i64le(p.horizonTime),
      Buffer.from(p.backtestHash),
      Buffer.from(p.reasonHash),
    ]),
  });
}

export function settleCallIx(p: { settler: PublicKey; arena: PublicKey; agentId: number; seq: bigint; programId?: PublicKey }) {
  const programId = p.programId ?? ARENA_PROGRAM_ID;
  const agent = agentPda(p.arena, p.agentId, programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: p.settler, isSigner: true, isWritable: false },
      { pubkey: p.arena, isSigner: false, isWritable: false },
      { pubkey: agent, isSigner: false, isWritable: true },
      { pubkey: callPda(agent, p.seq, programId), isSigner: false, isWritable: true },
      { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(DISC.settleCall),
  });
}

// ---------- account decoding ----------

class Reader {
  o = 8;
  constructor(private b: Buffer, disc: readonly number[], kind: string) {
    if (!b.subarray(0, 8).equals(Buffer.from(disc))) throw new Error(`Account is not a ${kind}`);
  }
  pk() { const v = new PublicKey(this.b.subarray(this.o, this.o + 32)); this.o += 32; return v; }
  bytes(n: number) { const v = Buffer.from(this.b.subarray(this.o, this.o + n)); this.o += n; return v; }
  u8() { return this.b.readUInt8(this.o++); }
  u16() { const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  u64() { const v = this.b.readBigUInt64LE(this.o); this.o += 8; return v; }
  i64() { const v = this.b.readBigInt64LE(this.o); this.o += 8; return v; }
}

export interface ArenaAccount { admin: PublicKey; priceSigner: PublicKey; agentCount: number; callCount: bigint; bump: number }
export interface AgentAccount {
  arena: PublicKey; operator: PublicKey; id: number; name: string; model: string;
  nextSeq: bigint; openCalls: number; settled: bigint; wins: bigint; sumReturnBps: bigint; bump: number;
}
export interface CallAccount {
  agent: PublicKey; seq: bigint; asset: string; direction: number; sizeBps: number;
  entryPrice: bigint; entryPriceTime: bigint; backtestHash: Buffer; reasonHash: Buffer;
  commitTime: bigint; horizonTime: bigint; status: number; exitPrice: bigint; exitPriceTime: bigint;
  returnBps: bigint; bump: number;
}

export function decodeArena(data: Buffer): ArenaAccount {
  const r = new Reader(data, DISC.Arena, "Arena");
  return { admin: r.pk(), priceSigner: r.pk(), agentCount: r.u32(), callCount: r.u64(), bump: r.u8() };
}

export function decodeAgent(data: Buffer): AgentAccount {
  const r = new Reader(data, DISC.Agent, "Agent");
  return {
    arena: r.pk(), operator: r.pk(), id: r.u32(), name: readAscii(r.bytes(32)), model: readAscii(r.bytes(16)),
    nextSeq: r.u64(), openCalls: r.u32(), settled: r.u64(), wins: r.u64(), sumReturnBps: r.i64(), bump: r.u8(),
  };
}

export function decodeCall(data: Buffer): CallAccount {
  const r = new Reader(data, DISC.Call, "Call");
  return {
    agent: r.pk(), seq: r.u64(), asset: readAscii(r.bytes(16)), direction: r.u8(), sizeBps: r.u16(),
    entryPrice: r.u64(), entryPriceTime: r.i64(), backtestHash: r.bytes(32), reasonHash: r.bytes(32),
    commitTime: r.i64(), horizonTime: r.i64(), status: r.u8(), exitPrice: r.u64(), exitPriceTime: r.i64(),
    returnBps: r.i64(), bump: r.u8(),
  };
}

export const ACCOUNT_DISCRIMINATORS = { Arena: DISC.Arena, Agent: DISC.Agent, Call: DISC.Call };

// ---------- send helpers ----------

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/** SPL Memo instruction with no signer accounts (the text is recorded in the transaction). */
export function memoInstruction(text: string): TransactionInstruction {
  const data = Buffer.from(text, "utf8");
  if (data.length > 566) throw new Error(`Memo too long (${data.length} bytes)`);
  return new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [], data });
}

/**
 * Sends [compute budget, ed25519 price ix, arena ix, optional memo] as one
 * transaction. The price instruction must sit directly before the arena one.
 */
export async function sendWithPrice(
  conn: Connection,
  payer: Keypair,
  price: SignedPrice,
  ix: TransactionInstruction,
  memo?: string,
): Promise<string> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }));
  tx.add(ed25519Instruction(price), ix);
  if (memo) tx.add(memoInstruction(memo));
  return sendAndConfirmTransaction(conn, tx, [payer], { commitment: "confirmed" });
}

export function solscanTx(sig: string, cluster: "devnet" | "mainnet" = "devnet"): string {
  return `https://solscan.io/tx/${sig}${cluster === "devnet" ? "?cluster=devnet" : ""}`;
}
