import {
  ComputeBudgetProgram,
  Ed25519Program,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { sha256Canonical, signEd25519Message } from "./attestation.js";
import { CoinGeckoClient } from "./coingecko.js";
import { computeRwaFairValue } from "./fairvalue.js";
import { withSolanaRpcFallback } from "./rpc.js";
import { computeBufferedCuLimit, inspectTransactionInstructions } from "./tx-guard.js";
import type { ApiCitation } from "./types.js";

export type OptionSide = "CALL_SPREAD" | "PUT_SPREAD";

export interface OptionUnderlyingConfig {
  id: string;
  symbol: string;
  name: string;
  kind: "crypto" | "rwa_247";
  coingeckoId?: string;
  rwaId?: string;
  solanaMint: string;
  defaultIv: number; // Annualized volatility fallback if OHLCV sparse
}

export const OPTION_UNDERLYINGS: OptionUnderlyingConfig[] = [
  {
    id: "sol",
    symbol: "SOL",
    name: "Solana",
    kind: "crypto",
    coingeckoId: "solana",
    solanaMint: "So11111111111111111111111111111111111111112",
    defaultIv: 0.72,
  },
  {
    id: "btc",
    symbol: "BTC",
    name: "Bitcoin",
    kind: "crypto",
    coingeckoId: "bitcoin",
    solanaMint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
    defaultIv: 0.54,
  },
  {
    id: "eth",
    symbol: "ETH",
    name: "Ethereum",
    kind: "crypto",
    coingeckoId: "ethereum",
    solanaMint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
    defaultIv: 0.64,
  },
  {
    id: "nvdax",
    symbol: "NVDAx",
    name: "Nvidia (24/7)",
    kind: "rwa_247",
    rwaId: "nvda-nvdax",
    solanaMint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
    defaultIv: 0.48,
  },
  {
    id: "tslax",
    symbol: "TSLAx",
    name: "Tesla (24/7)",
    kind: "rwa_247",
    rwaId: "tsla-tslax",
    solanaMint: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB",
    defaultIv: 0.58,
  },
  {
    id: "gldx",
    symbol: "GLDx",
    name: "Gold ETF (24/7)",
    kind: "rwa_247",
    rwaId: "gold-gldx",
    solanaMint: "Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re",
    defaultIv: 0.19,
  },
];

export interface OptionSpreadQuote {
  quoteId: string;
  underlyingId: string;
  symbol: string;
  name: string;
  kind: "crypto" | "rwa_247";
  side: OptionSide;
  spotPriceUsd: number;
  realizedVolAnnual: number;
  expiryHours: number;
  expiryIso: string;
  strikeLong: number;
  strikeShort: number;
  contracts: number;
  /** Defined-risk max cost (premium paid in USDC) */
  premiumUsd: number;
  /** Defined-risk max payout at expiry */
  maxPayoutUsd: number;
  /** Defined-risk max net profit (maxPayout - premium) */
  maxProfitUsd: number;
  maxMultiple: number;
  breakevenUsd: number;
  /** Risk-neutral probability of finishing in-the-money (%) */
  popPct: number;
  greeks: {
    delta: number;
    gamma: number;
    thetaDaily: number;
    vega: number;
  };
  /** Delta-equivalent USD notional for 1-click Jupiter spot hedge */
  deltaHedgeUsd: number;
  payoffCurve: Array<{ price: number; pnlUsd: number }>;
  attestation: {
    digest: string;
    canonicalMessage: string;
    signatureHex: string;
    signerPubkey: string;
  };
}

export interface OptionChainSnapshot {
  generatedAt: string;
  markets: Array<{
    underlying: OptionUnderlyingConfig;
    spotPriceUsd: number;
    change24hPct: number;
    realizedVolAnnual: number;
    callSpread24h: OptionSpreadQuote;
    putSpread24h: OptionSpreadQuote;
  }>;
  citations: ApiCitation[];
}

const SPL_MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
);

/** Standard normal CDF using Abramowitz & Stegun 7.1.26 approximation (accuracy < 7.5e-8) */
export function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/**
 * Exact Black-Scholes-Merton European option price & Greeks.
 */
export function blackScholes(params: {
  spot: number;
  strike: number;
  timeYears: number;
  vol: number;
  rate?: number;
  isCall: boolean;
}): {
  price: number;
  delta: number;
  gamma: number;
  thetaDaily: number;
  vega: number;
  d2: number;
} {
  const S = Math.max(1e-8, params.spot);
  const K = Math.max(1e-8, params.strike);
  const T = Math.max(1 / (365 * 24), params.timeYears);
  const sigma = Math.max(0.05, Math.min(3.0, params.vol));
  const r = params.rate ?? 0.045;
  const sqrtT = Math.sqrt(T);

  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const disc = Math.exp(-r * T);

  const price = params.isCall
    ? Math.max(0, S * normCdf(d1) - K * disc * normCdf(d2))
    : Math.max(0, K * disc * normCdf(-d2) - S * normCdf(-d1));

  const delta = params.isCall ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = normPdf(d1) / (S * sigma * sqrtT);
  const vega = (S * normPdf(d1) * sqrtT) / 100;
  const thetaAnnual = params.isCall
    ? -(S * normPdf(d1) * sigma) / (2 * sqrtT) - r * K * disc * normCdf(d2)
    : -(S * normPdf(d1) * sigma) / (2 * sqrtT) + r * K * disc * normCdf(-d2);

  return {
    price,
    delta,
    gamma,
    thetaDaily: thetaAnnual / 365,
    vega,
    d2,
  };
}

function roundStrike(price: number): number {
  if (price >= 10_000) return Math.round(price / 250) * 250;
  if (price >= 1_000) return Math.round(price / 25) * 25;
  if (price >= 100) return Math.round(price / 2) * 2;
  if (price >= 10) return Math.round(price * 2) / 2;
  return Number(price.toFixed(3));
}

/**
 * Prices a CallPut-style Defined-Risk Vertical Spread (Call Spread or Put Spread)
 * sized to an exact USD collateral budget (`notionalBudgetUsd` = max loss, zero liquidations).
 */
export function priceDefinedRiskSpread(params: {
  underlying: OptionUnderlyingConfig;
  spotPriceUsd: number;
  realizedVolAnnual: number;
  side: OptionSide;
  expiryHours: number;
  targetMovePct?: number;
  budgetUsd?: number;
}): OptionSpreadQuote {
  const S = params.spotPriceUsd;
  const T = Math.max(1, params.expiryHours) / (365 * 24);
  const vol = Math.max(0.12, Math.min(2.2, params.realizedVolAnnual));
  const movePct = Math.max(1.5, Math.min(25, Math.abs(params.targetMovePct ?? 5)));
  const budgetUsd = Math.max(5, Math.min(5000, params.budgetUsd ?? 25));

  const isCall = params.side === "CALL_SPREAD";
  const strikeLong = roundStrike(S * (isCall ? 1.005 : 0.995));
  const rawShort = S * (isCall ? 1 + movePct / 100 : 1 - movePct / 100);
  let strikeShort = roundStrike(rawShort);

  // Ensure non-zero spread width
  if (isCall && strikeShort <= strikeLong) {
    strikeShort = Number((strikeLong * 1.03).toFixed(2));
  } else if (!isCall && strikeShort >= strikeLong) {
    strikeShort = Number((strikeLong * 0.97).toFixed(2));
  }

  const spreadWidth = Math.abs(strikeShort - strikeLong);
  const longLeg = blackScholes({
    spot: S,
    strike: strikeLong,
    timeYears: T,
    vol,
    isCall,
  });
  const shortLeg = blackScholes({
    spot: S,
    strike: strikeShort,
    timeYears: T,
    vol,
    isCall,
  });

  // Spread premium per 1 unit of underlying (with 1.5% AMM liquidity spread)
  const rawUnitPremium = Math.max(
    spreadWidth * 0.08,
    Math.min(spreadWidth * 0.85, (longLeg.price - shortLeg.price) * 1.015)
  );
  const contracts = budgetUsd / rawUnitPremium;
  const maxPayoutUsd = contracts * spreadWidth;
  const maxProfitUsd = Math.max(0, maxPayoutUsd - budgetUsd);
  const maxMultiple = budgetUsd > 0 ? maxPayoutUsd / budgetUsd : 1;
  const breakevenUsd = isCall
    ? strikeLong + rawUnitPremium
    : strikeLong - rawUnitPremium;

  // Risk-neutral probability of finishing past breakeven
  const beBs = blackScholes({
    spot: S,
    strike: breakevenUsd,
    timeYears: T,
    vol,
    isCall,
  });
  const popPct = Math.round(
    (isCall ? normCdf(beBs.d2) : normCdf(-beBs.d2)) * 100
  );

  const netDelta = (longLeg.delta - shortLeg.delta) * contracts;
  const netGamma = (longLeg.gamma - shortLeg.gamma) * contracts;
  const netTheta = (longLeg.thetaDaily - shortLeg.thetaDaily) * contracts;
  const netVega = (longLeg.vega - shortLeg.vega) * contracts;
  const deltaHedgeUsd = Number((Math.abs(netDelta) * S).toFixed(2));

  // Build 13-point payoff curve across [-15%, +15%]
  const payoffCurve: Array<{ price: number; pnlUsd: number }> = [];
  const minP = S * (1 - Math.max(0.12, (movePct * 1.6) / 100));
  const maxP = S * (1 + Math.max(0.12, (movePct * 1.6) / 100));
  for (let i = 0; i <= 12; i++) {
    const p = minP + ((maxP - minP) * i) / 12;
    const intrinsic = isCall
      ? Math.max(0, Math.min(spreadWidth, p - strikeLong))
      : Math.max(0, Math.min(spreadWidth, strikeLong - p));
    const pnlUsd = contracts * intrinsic - budgetUsd;
    payoffCurve.push({
      price: Number(p.toFixed(p >= 100 ? 2 : 4)),
      pnlUsd: Number(pnlUsd.toFixed(2)),
    });
  }

  const expiryIso = new Date(
    Date.now() + params.expiryHours * 3600_000
  ).toISOString();

  const digest = sha256Canonical({
    underlying: params.underlying.symbol,
    side: params.side,
    spot: Number(S.toFixed(4)),
    vol: Number(vol.toFixed(4)),
    strikeLong,
    strikeShort,
    expiryHours: params.expiryHours,
    premiumUsd: Number(budgetUsd.toFixed(2)),
    maxPayoutUsd: Number(maxPayoutUsd.toFixed(2)),
  });
  const canonicalMessage = `SOL_OPT_V1:${digest.slice(0, 32)}`;
  const signed = signEd25519Message(canonicalMessage);

  return {
    quoteId: `opt_${digest.slice(0, 10)}`,
    underlyingId: params.underlying.id,
    symbol: params.underlying.symbol,
    name: params.underlying.name,
    kind: params.underlying.kind,
    side: params.side,
    spotPriceUsd: Number(S.toFixed(S >= 100 ? 2 : 4)),
    realizedVolAnnual: Number(vol.toFixed(3)),
    expiryHours: params.expiryHours,
    expiryIso,
    strikeLong,
    strikeShort,
    contracts: Number(contracts.toFixed(4)),
    premiumUsd: Number(budgetUsd.toFixed(2)),
    maxPayoutUsd: Number(maxPayoutUsd.toFixed(2)),
    maxProfitUsd: Number(maxProfitUsd.toFixed(2)),
    maxMultiple: Number(maxMultiple.toFixed(2)),
    breakevenUsd: Number(breakevenUsd.toFixed(S >= 100 ? 2 : 4)),
    popPct: Math.max(5, Math.min(92, popPct)),
    greeks: {
      delta: Number(netDelta.toFixed(4)),
      gamma: Number(netGamma.toFixed(6)),
      thetaDaily: Number(netTheta.toFixed(2)),
      vega: Number(netVega.toFixed(2)),
    },
    deltaHedgeUsd,
    payoffCurve,
    attestation: {
      digest,
      canonicalMessage,
      signatureHex: signed.signatureHex,
      signerPubkey: signed.signerPubkeyBase58,
    },
  };
}

/**
 * Fetches live CoinGecko prices for all 6 Solana option underlyings (SOL, BTC, ETH,
 * NVDAx, TSLAx, GLDx) and builds live Black-Scholes Call/Put spread chains.
 */
export async function fetchLiveOptionChain(
  cgClient?: CoinGeckoClient
): Promise<OptionChainSnapshot> {
  const cg = cgClient ?? new CoinGeckoClient();
  const citations: ApiCitation[] = [];

  const [simpleRes, nvdaFv, tslaFv, gldFv] = await Promise.all([
    cg.hasProKey
      ? cg.getSimplePrices(["solana", "bitcoin", "ethereum"]).catch(() => null)
      : Promise.resolve(null),
    computeRwaFairValue("nvda-nvdax", { cgClient: cg, skipJupiterQuote: true }).catch(
      () => null
    ),
    computeRwaFairValue("tsla-tslax", { cgClient: cg, skipJupiterQuote: true }).catch(
      () => null
    ),
    computeRwaFairValue("gold-gldx", { cgClient: cg, skipJupiterQuote: true }).catch(
      () => null
    ),
  ]);

  if (simpleRes) citations.push(simpleRes.citation);
  if (nvdaFv) citations.push(...nvdaFv.citations);
  if (tslaFv) citations.push(...tslaFv.citations);
  if (gldFv) citations.push(...gldFv.citations);

  const rwaMap = new Map([
    ["nvdax", nvdaFv],
    ["tslax", tslaFv],
    ["gldx", gldFv],
  ]);

  const markets: OptionChainSnapshot["markets"] = [];
  for (const u of OPTION_UNDERLYINGS) {
    let spot = 0;
    let change24h = 0;
    if (u.kind === "crypto" && u.coingeckoId && simpleRes) {
      spot = simpleRes.prices[u.coingeckoId]?.usd ?? 0;
      change24h = simpleRes.prices[u.coingeckoId]?.usd_24h_change ?? 0;
    } else if (u.kind === "rwa_247") {
      const fv = rwaMap.get(u.id);
      spot = fv?.perpFairPriceUsd ?? 0;
      change24h = fv?.impliedOpenGapPct ?? 0;
    }
    if (spot <= 0) continue;

    // Adjust annualized IV slightly by live 24h absolute move regime
    const liveVol = Math.min(
      1.8,
      Math.max(u.defaultIv * 0.8, u.defaultIv + Math.abs(change24h) / 100)
    );

    markets.push({
      underlying: u,
      spotPriceUsd: Number(spot.toFixed(spot >= 100 ? 2 : 4)),
      change24hPct: Number(change24h.toFixed(2)),
      realizedVolAnnual: Number(liveVol.toFixed(3)),
      callSpread24h: priceDefinedRiskSpread({
        underlying: u,
        spotPriceUsd: spot,
        realizedVolAnnual: liveVol,
        side: "CALL_SPREAD",
        expiryHours: 24,
        targetMovePct: u.id === "gldx" ? 2.5 : 5,
        budgetUsd: 25,
      }),
      putSpread24h: priceDefinedRiskSpread({
        underlying: u,
        spotPriceUsd: spot,
        realizedVolAnnual: liveVol,
        side: "PUT_SPREAD",
        expiryHours: 24,
        targetMovePct: u.id === "gldx" ? 2.5 : 5,
        budgetUsd: 25,
      }),
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    markets,
    citations: Array.from(
      new Map(citations.map((c) => [`${c.source}:${c.endpoint}`, c])).values()
    ),
  };
}

/**
 * Composes an unsigned, non-custodial Solana v0 VersionedTransaction that anchors
 * a Black-Scholes Defined-Risk Option Spread on Solana mainnet with:
 *   1. Buffered ComputeBudgetProgram
 *   2. Native Solana Ed25519Program verifying the signed CoinGecko option quote inside the validator
 *   3. Compact SPL Memo v2 immutable option ticket commitment
 * Pre-verified via txGuard allowlist and live Solana mainnet simulateTransaction.
 */
export async function composeOptionSpreadTx(params: {
  userPublicKey: string;
  quote: OptionSpreadQuote;
  builderCode?: string;
  rpcUrl?: string;
}): Promise<{
  transactionBase64: string;
  blockhash: string;
  memoText: string;
  computeUnitLimit: number;
  simulation: {
    executed: boolean;
    ok: boolean;
    unitsConsumed: number | null;
    error: string | null;
  };
}> {
  const payer = new PublicKey(params.userPublicKey);
  const q = params.quote;
  const builder = (params.builderCode ?? "DIRECT").slice(0, 12);
  const sideShort = q.side === "CALL_SPREAD" ? "CS" : "PS";
  const memoText = `OPT1|${q.symbol}|${sideShort}|${q.strikeLong}/${q.strikeShort}|${q.expiryHours}h|$${q.premiumUsd}|${builder}|${q.attestation.digest.slice(0, 10)}`;

  const coreIxs: TransactionInstruction[] = [
    Ed25519Program.createInstructionWithPublicKey({
      publicKey: bs58.decode(q.attestation.signerPubkey),
      message: Buffer.from(q.attestation.canonicalMessage, "utf8"),
      signature: Buffer.from(q.attestation.signatureHex, "hex"),
    }),
    new TransactionInstruction({
      programId: SPL_MEMO_PROGRAM_ID,
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      data: Buffer.from(memoText, "utf8"),
    }),
  ];

  const guard = inspectTransactionInstructions(coreIxs);
  if (!guard.ok) {
    throw new Error(guard.reason ?? "TX_GUARD_BLOCKED");
  }

  const { result: latestBlockhash } = await withSolanaRpcFallback(
    "option_blockhash",
    (conn) => conn.getLatestBlockhash("confirmed"),
    params.rpcUrl
  );

  const buildVtx = (units: number) =>
    new VersionedTransaction(
      new TransactionMessage({
        payerKey: payer,
        recentBlockhash: latestBlockhash.blockhash,
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units }),
          ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 15_000 }),
          ...coreIxs,
        ],
      }).compileToV0Message()
    );

  let simulation = {
    executed: false,
    ok: false,
    unitsConsumed: null as number | null,
    error: null as string | null,
  };

  try {
    const probe = buildVtx(400_000);
    const { result: sim } = await withSolanaRpcFallback(
      "simulate_option_tx",
      (conn) =>
        conn.simulateTransaction(probe, {
          sigVerify: false,
          replaceRecentBlockhash: true,
        }),
      params.rpcUrl
    );
    simulation = {
      executed: true,
      ok: sim.value.err === null,
      unitsConsumed: sim.value.unitsConsumed ?? null,
      error: sim.value.err ? JSON.stringify(sim.value.err) : null,
    };
  } catch (err) {
    simulation = {
      executed: true,
      ok: false,
      unitsConsumed: null,
      error: err instanceof Error ? err.message : "Simulation failed",
    };
  }

  const computeUnitLimit = computeBufferedCuLimit(
    simulation.unitsConsumed,
    250_000
  );
  const vtx = buildVtx(computeUnitLimit);

  return {
    transactionBase64: Buffer.from(vtx.serialize()).toString("base64"),
    blockhash: latestBlockhash.blockhash,
    memoText,
    computeUnitLimit,
    simulation,
  };
}
