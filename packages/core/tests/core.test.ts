import assert from "node:assert/strict";
import test from "node:test";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  applyScaledUiAmount,
  calculateBuilderFeeSplit,
  canonicalStringify,
  computeBufferedCuLimit,
  computeFilteredPeakPrice,
  computeFlatlineHazard,
  decodeSolanaMintBuffer,
  DEFAULT_AGENT_POLICY,
  detectMarketRegime,
  evaluateAgentPolicyGate,
  inspectTransactionInstructions,
  OPTION_UNDERLYINGS,
  priceDefinedRiskSpread,
  reconstructFifoPosition,
  sha256Canonical,
  signEd25519Message,
  stripSecrets,
  TOKEN_2022_PROGRAM_ID,
  validateBuilderRegistration,
  verifyEd25519Message,
} from "../src/index.js";

test("Token-2022 binary TLV decoder extracts ScaledUiAmountConfig & TransferFeeConfig", () => {
  // Build a realistic 82-byte Mint + padding to 165 + AccountType(1) + TransferFeeConfig(type 1) + ScaledUiAmountConfig(type 25)
  const buf = new Uint8Array(166 + 4 + 108 + 4 + 56);
  const view = new DataView(buf.buffer);

  // Supply = 1_000_000_000_000 (10,000 raw tokens at 8 decimals)
  view.setBigUint64(36, 1_000_000_000_000n, true);
  buf[44] = 8; // decimals
  buf[45] = 1; // initialized
  buf[165] = 1; // AccountType::Mint

  // Extension 1: TransferFeeConfig (typeId = 1, length = 108)
  let off = 166;
  view.setUint16(off, 1, true);
  view.setUint16(off + 2, 108, true);
  off += 4;
  view.setUint16(off + 106, 15, true); // newerTransferFee = 15 bps
  off += 108;

  // Extension 2: ScaledUiAmountConfig (typeId = 25, length = 56)
  view.setUint16(off, 25, true);
  view.setUint16(off + 2, 56, true);
  off += 4;
  view.setFloat64(off + 32, 1.0, true); // old multiplier = 1.0
  view.setBigInt64(off + 40, 1_700_000_000n, true); // effective in the past
  view.setFloat64(off + 48, 10.0, true); // 10-for-1 stock split multiplier!

  const decoded = decodeSolanaMintBuffer(
    "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
    TOKEN_2022_PROGRAM_ID,
    buf,
    1_750_000_000
  );

  assert.equal(decoded.exists, true);
  assert.equal(decoded.programKind, "token-2022");
  assert.equal(decoded.decimals, 8);
  assert.equal(decoded.transferFeeBps, 15);
  assert.equal(decoded.scaledUiMultiplier, 10.0);
  assert.equal(decoded.uiSupply, 100_000);
  assert.equal(decoded.extensions.length, 2);
  assert.equal(decoded.extensions[1].name, "ScaledUiAmountConfig");
  assert.equal(applyScaledUiAmount("100000000", 8, decoded.scaledUiMultiplier), 10);
});

test("Ed25519 attestation signing and independent verification succeed and reject tampering", () => {
  const digest = sha256Canonical({ b: 2, a: 1 });
  const digest2 = sha256Canonical({ a: 1, b: 2 });
  assert.equal(digest, digest2);
  assert.equal(canonicalStringify({ b: 2, a: 1 }), '{"a":1,"b":2}');

  const msg = `SKIM_FV_V1|mint=Xsc9|fv=142.5000|cg=${digest.slice(0, 16)}`;
  const signed = signEd25519Message(msg);

  assert.equal(
    verifyEd25519Message(msg, signed.signatureHex, signed.signerPubkeyBase58),
    true
  );
  assert.equal(
    verifyEd25519Message(`${msg}|tampered`, signed.signatureHex, signed.signerPubkeyBase58),
    false
  );
});

test("FIFO + liquidity-filtered MFE rejects low-volume scam wicks and computes true round-trip loss", () => {
  const t0 = 1_760_000_000;
  const candles = [
    { timestamp: t0, open: 1.0, high: 1.2, low: 0.9, close: 1.1, volumeUsd: 80_000 },
    // Fake thin-pool 1-block scam wick to $25 with $200 volume -> MUST be filtered!
    { timestamp: t0 + 3600, open: 1.1, high: 25.0, low: 1.0, close: 1.2, volumeUsd: 200 },
    // Genuine high-volume rally to $4.0
    { timestamp: t0 + 7200, open: 1.2, high: 4.0, low: 1.2, close: 3.8, volumeUsd: 250_000 },
    // Round-trip crash back to $1.2
    { timestamp: t0 + 10800, open: 3.8, high: 3.8, low: 1.1, close: 1.2, volumeUsd: 190_000 },
  ];

  const { peakPrice, wickFiltered } = computeFilteredPeakPrice(
    candles,
    t0,
    t0 + 14400,
    500_000
  );
  assert.equal(wickFiltered, true);
  assert.equal(peakPrice, 4.0);

  const pos = reconstructFifoPosition(
    "FakeMemeMint1111111111111111111111111111111",
    "MEME",
    [
      {
        txHash: "tx1",
        timestamp: t0,
        side: "buy",
        tokenMint: "FakeMemeMint1111111111111111111111111111111",
        tokenSymbol: "MEME",
        tokenAmount: 1000,
        priceUsd: 1.0,
        volumeUsd: 1000,
        poolAddress: "Pool1",
        dex: "raydium",
      },
    ],
    {
      mint: "FakeMemeMint1111111111111111111111111111111",
      symbol: "MEME",
      name: "MEME",
      balance: 1000,
      priceUsd: 1.2,
      valueUsd: 1200,
      priceChange24hPct: -65,
      liquidityUsd: 500_000,
      poolAddress: "Pool1",
      logoUrl: null,
      isRwa: false,
      isStableOrSol: false,
    },
    candles,
    "Pool1",
    500_000,
    t0 + 14400
  );

  assert.ok(pos);
  assert.equal(pos.costBasisUsd, 1000);
  assert.equal(pos.peakUnrealizedValueUsd, 4000);
  assert.equal(pos.retainedProfitUsd, 200);
  assert.equal(pos.roundTripLossUsd, 2800);
  assert.equal(pos.wickFiltered, true);
});

test("Market regime detector accurately classifies NYSE Open vs Weekend Closed", () => {
  // Saturday Dec 12, 2026 at 18:00 UTC -> Weekend Closed
  const sat = detectMarketRegime(new Date("2026-12-12T18:00:00Z"));
  assert.equal(sat.regime, "WEEKEND_CLOSED");
  assert.equal(sat.isTradFiOpen, false);

  // Thursday Dec 10, 2026 at 16:00 UTC (11:00 AM ET) -> NYSE Open
  const thuOpen = detectMarketRegime(new Date("2026-12-10T16:00:00Z"));
  assert.equal(thuOpen.regime, "NYSE_OPEN");
  assert.equal(thuOpen.isTradFiOpen, true);
});

test("txGuard allows verified Solana programs, rejects rogue programs, and buffers CU above estimate", () => {
  const safeIx = new TransactionInstruction({
    programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    keys: [],
    data: Buffer.from("SKIM_TEST"),
  });
  assert.equal(inspectTransactionInstructions([safeIx]).ok, true);

  const rogueIx = new TransactionInstruction({
    programId: new PublicKey("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"),
    keys: [],
    data: Buffer.alloc(0),
  });
  const rogueCheck = inspectTransactionInstructions([safeIx, rogueIx]);
  assert.equal(rogueCheck.ok, false);
  assert.equal(rogueCheck.rejectedPrograms.length, 1);

  // Stock Port Rule 3: CU limit never below estimate * 1.2; defaults to 1.35x buffered
  assert.equal(computeBufferedCuLimit(400_000), 540_000);
  assert.equal(computeBufferedCuLimit(100_000), 250_000);
  assert.equal(computeBufferedCuLimit(1_200_000), 1_400_000);
});

test("safeError strips CoinGecko keys, RPC URLs, and Bearer tokens from error strings", () => {
  const dirty =
    "Failed https://mainnet.helius-rpc.com/?api-key=secret123 with x-cg-pro-api-key: CG-AbCdEf123456 and Bearer tok_999";
  const clean = stripSecrets(dirty);
  assert.equal(clean.includes("secret123"), false);
  assert.equal(clean.includes("CG-AbCdEf123456"), false);
  assert.equal(clean.includes("tok_999"), false);
});

test("Pulse pool hazard model separates thin/bleeding pools from healthy pools", () => {
  const highRisk = computeFlatlineHazard({
    liquidityUsd: 12_000,
    volume24hUsd: 400_000,
    priceChange1hPct: -22,
    priceChange24hPct: -35,
    buys24h: 40,
    sells24h: 120,
    poolAgeHours: 2,
  });
  assert.equal(highRisk.pulseStatus, "CRITICAL");
  assert.ok(highRisk.flatlineProbabilityPct >= 75);

  const healthy = computeFlatlineHazard({
    liquidityUsd: 5_000_000,
    volume24hUsd: 2_000_000,
    priceChange1hPct: 3.5,
    priceChange24hPct: 12,
    buys24h: 800,
    sells24h: 400,
    poolAgeHours: 1200,
  });
  assert.equal(healthy.pulseStatus, "HEALTHY");
  assert.ok(healthy.flatlineProbabilityPct < 30);
});

test("HARVEST policy gate enforces kill switch, liquidity floor, size cap, and min net edge", () => {
  const pass = evaluateAgentPolicyGate({
    grossEdgeBps: 85,
    liquidityUsd: 400_000,
    notionalUsd: 25,
    dailyRealizedLossUsd: 0,
    policy: DEFAULT_AGENT_POLICY,
  });
  assert.equal(pass.allow, true);
  assert.equal(pass.netEdgeBps, 50);

  const killSwitch = evaluateAgentPolicyGate({
    grossEdgeBps: 120,
    liquidityUsd: 500_000,
    notionalUsd: 25,
    dailyRealizedLossUsd: 15,
    policy: DEFAULT_AGENT_POLICY,
  });
  assert.equal(killSwitch.allow, false);
  assert.ok(killSwitch.reason.startsWith("KILL_SWITCH"));

  const thinPool = evaluateAgentPolicyGate({
    grossEdgeBps: 120,
    liquidityUsd: 20_000,
    notionalUsd: 25,
    dailyRealizedLossUsd: 0,
    policy: DEFAULT_AGENT_POLICY,
  });
  assert.equal(thinPool.allow, false);
  assert.ok(thinPool.reason.startsWith("THIN_POOL"));
});

test("Builder-Code registration validates Solana wallet and computes protocol/builder fee splits", () => {
  const profile = validateBuilderRegistration({
    code: "alpha_bot_1",
    displayName: "Alpha Bot",
    feeWallet: "DJqXxfMgGjvxBGxdzg56vDy5PRTzQyiVkCYm88irGECL",
    builderFeeBps: 10,
  });
  assert.equal(profile.code, "ALPHA_BOT_1");
  assert.equal(profile.totalFeeBps, 25);

  const split = calculateBuilderFeeSplit(1000, 10, 15);
  assert.equal(split.totalFeeUsd, 2.5);
  assert.equal(split.protocolFeeUsd, 1.5);
  assert.equal(split.builderFeeUsd, 1.0);
});

test("Black-Scholes defined-risk Call & Put spreads compute bounded payoff, Greeks, and Ed25519 proof", () => {
  const sol = OPTION_UNDERLYINGS[0];
  const call = priceDefinedRiskSpread({
    underlying: sol,
    spotPriceUsd: 140,
    realizedVolAnnual: 0.72,
    side: "CALL_SPREAD",
    expiryHours: 24,
    targetMovePct: 6,
    budgetUsd: 50,
  });
  assert.equal(call.premiumUsd, 50);
  assert.ok(call.maxPayoutUsd > 50);
  assert.ok(call.strikeShort > call.strikeLong);
  assert.ok(call.greeks.delta > 0);
  assert.equal(call.payoffCurve.length, 13);
  assert.ok(
    verifyEd25519Message(
      call.attestation.canonicalMessage,
      call.attestation.signatureHex,
      call.attestation.signerPubkey
    )
  );

  const put = priceDefinedRiskSpread({
    underlying: sol,
    spotPriceUsd: 140,
    realizedVolAnnual: 0.72,
    side: "PUT_SPREAD",
    expiryHours: 72,
    targetMovePct: 6,
    budgetUsd: 50,
  });
  assert.ok(put.strikeShort < put.strikeLong);
  assert.ok(put.greeks.delta < 0);
});
