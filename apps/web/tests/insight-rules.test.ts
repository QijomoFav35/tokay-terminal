import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanNote, leanOf, noteOk } from "../src/lib/insight-rules";

const facts = { stock: "META", whaleBuyUsd: 29486, whaleSellUsd: 36158, tradesBuys24h: 1088, tradesSells24h: 1544, tokenPremiumToSharePct: 0.28 };

test("a note quoting only the card's numbers passes, including rounded thousands", () => {
  assert.equal(noteOk("Whales sold $36,158 against $29.5k bought; sells (1,544) outnumber buys (1,088), with the token 0.28% above the share.", facts), true);
});

test("a note with a number that is not on the card is dropped", () => {
  assert.equal(noteOk("Whales sold $52,000 in the last hour.", facts), false);
});

test("forecasting words are dropped", () => {
  assert.equal(noteOk("Sells outnumber buys (1,544 vs 1,088), suggesting downward pressure.", facts), false);
  assert.equal(noteOk("The token at 0.28% above the share will likely fall.", facts), false);
});

test("field names leaking from the prompt are dropped", () => {
  assert.equal(noteOk("tokenPremiumToSharePct is null, so the pool is thin.", facts), false);
});

test("notes are tidied: no em dash, no minus before 'below', thousands separators", () => {
  assert.equal(cleanNote("Whales bought $57943 — the token is -0.41% below the share."), "Whales bought $57,943, the token is 0.41% below the share.");
});

const w = (buys: number, sells: number, buyUsd: number, sellUsd: number) => ({ buys, sells, buyUsd, sellUsd });
test("lean: clearly one-sided whale dollars decide it", () => {
  assert.equal(leanOf({ whales: w(11, 3, 44_245, 23_274), flow: { buys24h: 3549, sells24h: 3615 } }).lean, "call");
  assert.equal(leanOf({ whales: w(2, 2, 5_666, 11_648), flow: { buys24h: 4488, sells24h: 4449 } }).lean, "put");
});

test("lean: without whales, trade counts must be at least 15% one-sided over 100+ trades", () => {
  assert.equal(leanOf({ whales: w(0, 0, 0, 0), flow: { buys24h: 254, sells24h: 422 } }).lean, "put");
  assert.equal(leanOf({ whales: w(0, 0, 0, 0), flow: { buys24h: 385, sells24h: 468 } }).lean, null);
  assert.equal(leanOf({ whales: w(0, 0, 0, 0), flow: { buys24h: 10, sells24h: 40 } }).lean, null);
});

test("lean: one whale trade alone is not enough", () => {
  assert.equal(leanOf({ whales: w(0, 1, 0, 5_425), flow: { buys24h: 100, sells24h: 100 } }).lean, null);
});
