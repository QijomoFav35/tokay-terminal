export type TokenProgramKind = "spl-token" | "token-2022";

export type RwaCategory = "equity" | "etf" | "commodity";

export interface SolanaRwaAsset {
  id: string; // Internal canonical ID, e.g. "nvda", "tsla", "aapl", "gold"
  symbol: string; // Solana token symbol, e.g. "NVDAx", "GLDx", "GOLD"
  underlyingSymbol: string; // TradFi ticker, e.g. "NVDA", "XAU"
  name: string;
  issuer: string;
  category: RwaCategory;
  mint: string;
  decimals: number;
  program: TokenProgramKind;
  coingeckoRwaIds: string[]; // Candidate IDs to match against GET /rwas/list & /derivatives/underlyings
  coingeckoCoinId?: string; // Fallback CoinGecko coin ID if needed
  defaultTargetWeight?: number;
  description: string;
}

export interface Token2022ExtensionSummary {
  typeId: number;
  name: string;
  byteLength: number;
}

export interface Token2022MintState {
  mint: string;
  exists: boolean;
  ownerProgram: string;
  programKind: TokenProgramKind | "unknown";
  decimals: number;
  rawSupply: string;
  uiSupply: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** Active split / corporate-action multiplier from ScaledUiAmountConfig (1.0 if absent) */
  scaledUiMultiplier: number;
  scaledUiPendingMultiplier: number | null;
  scaledUiPendingEffectiveAt: number | null;
  /** Active transfer fee in basis points from TransferFeeConfig (0 if absent) */
  transferFeeBps: number;
  extensions: Token2022ExtensionSummary[];
  fetchedAt: number;
}

export interface ApiCitation {
  source: "coingecko_pro" | "geckoterminal_public" | "solana_rpc" | "jupiter";
  endpoint: string;
  fetchedAt: string;
}

export interface WalletBalanceItem {
  mint: string;
  symbol: string;
  name: string;
  balance: number;
  priceUsd: number;
  valueUsd: number;
  priceChange24hPct: number | null;
  liquidityUsd: number | null;
  poolAddress: string | null;
  logoUrl: string | null;
  isRwa: boolean;
  isStableOrSol: boolean;
}

export interface WalletTradeItem {
  txHash: string;
  timestamp: number; // Unix seconds
  side: "buy" | "sell";
  tokenMint: string;
  tokenSymbol: string;
  tokenAmount: number;
  priceUsd: number;
  volumeUsd: number;
  poolAddress: string | null;
  dex: string | null;
}

export interface WalletPnlSummary {
  wallet: string;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalPnlUsd: number;
  winRatePct: number | null;
  totalTrades: number;
  tokenPnl: Array<{
    mint: string;
    symbol: string;
    realizedPnlUsd: number;
    unrealizedPnlUsd: number;
    avgBuyPriceUsd: number | null;
    currentPriceUsd: number | null;
    holdingAmount: number;
    holdingValueUsd: number;
  }>;
}

export interface OhlcvCandle {
  timestamp: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface RoundTripPosition {
  mint: string;
  symbol: string;
  poolAddress: string | null;
  entryTimestamp: number;
  exitTimestamp: number | null; // null if still held
  status: "open" | "closed";
  costBasisUsd: number;
  peakUnrealizedValueUsd: number; // Liquidity-filtered MFE
  currentOrRealizedValueUsd: number;
  peakMultiple: number;
  roundTripLossUsd: number; // max(0, peakUnrealizedValueUsd - currentOrRealizedValueUsd) when peak > costBasis
  retainedProfitUsd: number;
  wickFiltered: boolean;
  poolLiquidityUsd: number | null;
  tradesCount: number;
}

export interface CounterfactualRwaOutcome {
  rwaAssetId: string;
  rwaSymbol: string;
  rwaName: string;
  rwaMint: string;
  skimBps: number;
  totalSkimmedPrincipalUsd: number;
  estimatedUnitsOwned: number;
  currentValueUsd: number;
  rwaAppreciationUsd: number;
  rwaReturnPct: number;
  currentRwaPriceUsd: number;
}

export interface RoundTripReceipt {
  receiptId: string;
  wallet: string;
  generatedAt: string;
  skimBps: number;
  dataSourceMode: "coingecko_analyst_live" | "public_fallback" | "demo_snapshot";
  summary: {
    analyzedTokens: number;
    analyzedTrades: number;
    totalPeakUnrealizedGainsUsd: number;
    totalRetainedGainsUsd: number;
    totalRoundTripTaxUsd: number;
    roundTripRatioPct: number; // % of peak gains given back
    greenPositionsCount: number;
    greenPositionsSkimmableUsd: number;
  };
  positions: RoundTripPosition[];
  counterfactuals: CounterfactualRwaOutcome[];
  /** Deterministic SHA-256 digest of the canonical receipt JSON */
  evidenceDigest: string;
  /** Ed25519 signature over evidenceDigest */
  signatureHex: string;
  signerPubkey: string;
  citations: ApiCitation[];
}

export type MarketRegime =
  | "NYSE_OPEN"
  | "PRE_MARKET"
  | "AFTER_HOURS"
  | "WEEKEND_CLOSED";

export interface MarketRegimeInfo {
  regime: MarketRegime;
  isTradFiOpen: boolean;
  label: string;
  nyTimeIso: string;
  nextTransitionLabel: string;
}

export interface FairValueAttestation {
  version: 1;
  rwaId: string;
  rwaSymbol: string;
  rwaMint: string;
  regime: MarketRegime;
  timestampSec: number;
  expiresAtSec: number;
  perpFairPriceUsd: number;
  tradFiReferencePriceUsd: number;
  dexSpotPriceUsd: number;
  jupiterEffectivePriceUsd: number | null;
  impliedOpenGapPct: number;
  spreadDislocationBps: number;
  maxAllowedSpreadBps: number;
  safeToSettle: boolean;
  openInterestUsd: number;
  perpVolume24hUsd: number;
  fundingRate: number | null;
  scaledUiMultiplier: number;
  cgSourceDigest: string;
  /** Canonical UTF-8 payload string signed with Ed25519 and verified on Solana runtime */
  canonicalMessage: string;
  messageHex: string;
  signatureHex: string;
  signerPubkeyBase58: string;
  signerPubkeyHex: string;
}

export interface FairValueQuote {
  asset: SolanaRwaAsset;
  regime: MarketRegimeInfo;
  token2022: Token2022MintState | null;
  perpFairPriceUsd: number;
  tradFiReferencePriceUsd: number;
  dexSpotPriceUsd: number;
  jupiterEffectivePriceUsd: number | null;
  impliedOpenGapPct: number;
  spreadDislocationBps: number;
  guardStatus: "SAFE" | "CAUTION" | "BLOCKED";
  guardReason: string;
  openInterestUsd: number;
  perpVolume24hUsd: number;
  fundingRate: number | null;
  dexLiquidityUsd: number | null;
  attestation: FairValueAttestation;
  citations: ApiCitation[];
}

export interface SkimLegPlan {
  inputMint: string;
  inputSymbol: string;
  holdingAmount: number;
  holdingValueUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  skimPercent: number;
  skimAmountUi: number;
  skimAmountAtomic: string;
  skimValueUsd: number;
  targetRwa: SolanaRwaAsset;
  fairValueGuard: {
    status: "SAFE" | "CAUTION" | "BLOCKED";
    spreadDislocationBps: number;
    impliedOpenGapPct: number;
    regime: MarketRegime;
    reason: string;
  };
}

export interface SkimPlan {
  wallet: string;
  generatedAt: string;
  targetRwa: SolanaRwaAsset;
  fairValue: FairValueQuote;
  skimPercent: number;
  platformFeeBps: number;
  eligibleGreenBags: SkimLegPlan[];
  totalSkimmableUsd: number;
  estimatedRwaUnitsOut: number;
  estimatedPlatformFeeUsd: number;
  citations: ApiCitation[];
}

export interface ComposedSkimTx {
  /** Fair-value floor enforced on-chain via Jupiter otherAmountThreshold (null when input is not USDC). */
  fairValueMinOutAtomic?: string | null;
  minOutEnforced?: boolean;
  effectiveSlippageBps?: number;
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  inputMint: string;
  outputMint: string;
  inputAmountAtomic: string;
  expectedOutputAtomic: string;
  expectedOutputUi: number;
  scaledUiMultiplier: number;
  platformFeeBps: number;
  priorityFeeMicroLamports: number;
  computeUnitLimit: number;
  instructionSummary: Array<{
    index: number;
    program: string;
    label: string;
    details: string;
  }>;
  attestation: FairValueAttestation;
  memoReceipt: string;
  simulation: {
    executed: boolean;
    ok: boolean;
    unitsConsumed: number | null;
    error: string | null;
    logsPreview: string[];
  };
  jupiterApiVersion: "v2" | "v1";
}
