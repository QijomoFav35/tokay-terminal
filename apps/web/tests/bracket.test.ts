import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCreate, type BracketPlan } from "../src/lib/bracket.js";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const plan: BracketPlan = { available: true, symbol: "METAx", mint: "MINT", decimals: 8, multiplier: 1, tpPriceUsd: 700, slPriceUsd: 640, expiresAtMs: 2_000_000 };
const ok = { orderType: "oco", depositRequestId: "d", depositSignedTx: "tx", userPubkey: "u", inputMint: "MINT", triggerMint: "MINT", outputMint: USDC, inputAmount: "3753714", expiresAt: 1_500_000, tpPriceUsd: 700, slPriceUsd: 640 };

test("an order matching the research levels passes", () => assert.doesNotThrow(() => checkCreate(ok, plan, USDC, 1_000_000)));
test("levels other than the research's are refused", () => {
  assert.throws(() => checkCreate({ ...ok, tpPriceUsd: 800 }, plan, USDC, 1_000_000), /research's own/);
  assert.throws(() => checkCreate({ ...ok, slPriceUsd: 500 }, plan, USDC, 1_000_000), /research's own/);
});
test("wrong token, wrong output, or an order outliving the setup are refused", () => {
  assert.throws(() => checkCreate({ ...ok, inputMint: "OTHER" }, plan, USDC, 1_000_000), /verified token/);
  assert.throws(() => checkCreate({ ...ok, outputMint: "OTHER" }, plan, USDC, 1_000_000), /USDC/);
  assert.throws(() => checkCreate({ ...ok, expiresAt: 3_000_000 }, plan, USDC, 1_000_000), /no later than the setup/);
  assert.throws(() => checkCreate({ ...ok, expiresAt: 900_000 }, plan, USDC, 1_000_000), /future/);
});
test("bad amounts, slippage and unavailable plans are refused", () => {
  assert.throws(() => checkCreate({ ...ok, inputAmount: "0" }, plan, USDC, 1_000_000), /positive whole/);
  assert.throws(() => checkCreate({ ...ok, slSlippageBps: 9000 }, plan, USDC, 1_000_000), /0–3000/);
  assert.throws(() => checkCreate(ok, { available: false, reason: "No key", symbol: "METAx" }, USDC, 1_000_000), /No key/);
});
