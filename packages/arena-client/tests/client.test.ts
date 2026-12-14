import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import {
  encodePriceMessage, decodePriceMessage, signPrice, verifySignedPrice, ed25519Instruction,
  toPriceUnits, arenaPda, agentPda, callPda, commitCallIx, ARENA_PROGRAM_ID, PRICE_MSG_LEN,
} from "../src/index.ts";
import { CoinGeckoPriceSource, PriceSigner } from "../src/signer.ts";

const arena = new PublicKey("11111111111111111111111111111112");

test("price message is 72 bytes and round-trips", () => {
  const a = { arena, asset: "NVDAx", price: 18_012_345_678n, priceTime: 1_765_800_000 };
  const m = encodePriceMessage(a);
  assert.equal(m.length, PRICE_MSG_LEN);
  assert.equal(m.subarray(0, 8).toString("ascii"), "TOKAYPX1");
  const d = decodePriceMessage(m);
  assert.equal(d.asset, "NVDAx");
  assert.equal(d.price, a.price);
  assert.equal(d.priceTime, a.priceTime);
  assert.ok(d.arena.equals(arena));
});

test("toPriceUnits scales by 1e8 and rejects bad prices", () => {
  assert.equal(toPriceUnits(180.12345678), 18_012_345_678n);
  assert.equal(toPriceUnits(0.5), 50_000_000n);
  assert.throws(() => toPriceUnits(0));
  assert.throws(() => toPriceUnits(Number.NaN));
});

test("signed price verifies, tampered does not", () => {
  const kp = nacl.sign.keyPair();
  const sp = signPrice({ arena, asset: "TSLAx", price: 1n, priceTime: 5 }, kp.secretKey);
  assert.ok(verifySignedPrice(sp));
  sp.message[60] ^= 1;
  assert.ok(!verifySignedPrice(sp));
});

test("ed25519 instruction keeps all data in its own instruction", () => {
  const kp = nacl.sign.keyPair();
  const sp = signPrice({ arena, asset: "NVDAx", price: 1n, priceTime: 5 }, kp.secretKey);
  const ix = ed25519Instruction(sp);
  const d = ix.data;
  assert.equal(d[0], 1);
  assert.equal(d.readUInt16LE(4), 0xffff);
  assert.equal(d.readUInt16LE(8), 0xffff);
  assert.equal(d.readUInt16LE(14), 0xffff);
  assert.equal(d.readUInt16LE(12), PRICE_MSG_LEN);
  assert.equal(d.length, 16 + 64 + 32 + 72);
  assert.ok(Buffer.from(d.subarray(112)).equals(sp.message));
});

test("PDAs and commit instruction layout", () => {
  const admin = Keypair.generate().publicKey;
  const ar = arenaPda(admin);
  const ag = agentPda(ar, 0);
  const ix = commitCallIx({
    operator: admin, arena: ar, agentId: 0, seq: 3n, asset: "NVDAx", direction: 1, sizeBps: 250,
    horizonTime: 1_765_803_600, backtestHash: new Uint8Array(32).fill(1), reasonHash: new Uint8Array(32).fill(2),
  });
  assert.ok(ix.programId.equals(ARENA_PROGRAM_ID));
  assert.ok(ix.keys[3].pubkey.equals(callPda(ag, 3n)));
  assert.equal(ix.data.length, 8 + 16 + 1 + 2 + 8 + 32 + 32);
  assert.equal(ix.data[24], 1);
  assert.equal(ix.data.readUInt16LE(25), 250);
});

function fakeFetch(body: unknown, seen: string[]) {
  return async (url: string) => {
    seen.push(url);
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

test("price source reads simple/price with CoinGecko's own timestamp", async () => {
  const seen: string[] = [];
  const src = new CoinGeckoPriceSource({
    apiKey: "test", fetcher: fakeFetch({ "nvidia-xstock": { usd: 181.5, last_updated_at: 1_765_800_010 } }, seen),
  });
  const p = await src.latest("NVDAx");
  assert.equal(p.usd, 181.5);
  assert.equal(p.time, 1_765_800_010);
  assert.match(seen[0], /simple\/price\?ids=nvidia-xstock/);
});

test("exit price is the first point at or after the horizon", async () => {
  const seen: string[] = [];
  const t = 1_765_803_600;
  const src = new CoinGeckoPriceSource({
    apiKey: "test",
    fetcher: fakeFetch({ prices: [[(t - 60) * 1000, 1], [(t + 290) * 1000, 2], [(t + 30) * 1000, 3]] }, seen),
  });
  const p = await src.atOrAfter("NVDAx", t);
  assert.equal(p.usd, 3);
  assert.equal(p.time, t + 30);
});

test("signer logs every signature with its CoinGecko endpoint", async () => {
  const kp = nacl.sign.keyPair();
  const src = new CoinGeckoPriceSource({
    apiKey: "test", fetcher: fakeFetch({ "tesla-xstock": { usd: 400, last_updated_at: 99 } }, []),
  });
  const signer = new PriceSigner(kp.secretKey, src, arena);
  const sp = await signer.signLatest("TSLAx");
  assert.ok(verifySignedPrice(sp));
  assert.ok(sp.signer.equals(signer.publicKey));
  assert.equal(signer.log.length, 1);
  assert.match(signer.log[0].endpoint, /tesla-xstock/);
});

test("unknown asset is refused", async () => {
  const src = new CoinGeckoPriceSource({ apiKey: "test", fetcher: fakeFetch({}, []) });
  await assert.rejects(src.latest("ZZZZx"), /No CoinGecko id/);
});
