import { PublicKey } from "@solana/web3.js";

export interface BuilderCodeProfile {
  code: string;
  displayName: string;
  feeWallet: string;
  builderFeeBps: number;
  protocolFeeBps: number;
  totalFeeBps: number;
  createdAtIso: string;
  tradesRouted: number;
  volumeUsd: number;
  builderFeesEarnedUsd: number;
  protocolFeesEarnedUsd: number;
}

export interface FeeSplitCalculation {
  totalFeeBps: number;
  protocolFeeBps: number;
  builderFeeBps: number;
  totalFeeUsd: number;
  protocolFeeUsd: number;
  builderFeeUsd: number;
}

export const PROTOCOL_BASE_FEE_BPS = 15;
export const MAX_BUILDER_FEE_BPS = 75;

/**
 * Validates and normalizes a Solana Builder Code (Hyperliquid Builder Codes model on Solana).
 */
export function normalizeBuilderCode(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 20);
  if (cleaned.length < 2) {
    throw new Error("Builder code must be 2-20 alphanumeric characters.");
  }
  return cleaned;
}

export function validateBuilderRegistration(params: {
  code: string;
  displayName: string;
  feeWallet: string;
  builderFeeBps?: number;
}): BuilderCodeProfile {
  const code = normalizeBuilderCode(params.code);
  const displayName = params.displayName.trim().slice(0, 40) || code;

  // Validate Solana base58 public key strictly
  let feeWallet: string;
  try {
    feeWallet = new PublicKey(params.feeWallet.trim()).toBase58();
  } catch {
    throw new Error("Invalid Solana fee wallet public key.");
  }

  const builderFeeBps = Math.min(
    MAX_BUILDER_FEE_BPS,
    Math.max(0, Math.round(params.builderFeeBps ?? 10))
  );
  const protocolFeeBps = PROTOCOL_BASE_FEE_BPS;

  return {
    code,
    displayName,
    feeWallet,
    builderFeeBps,
    protocolFeeBps,
    totalFeeBps: protocolFeeBps + builderFeeBps,
    createdAtIso: new Date().toISOString(),
    tradesRouted: 0,
    volumeUsd: 0,
    builderFeesEarnedUsd: 0,
    protocolFeesEarnedUsd: 0,
  };
}

/**
 * Computes exact protocol + builder fee split for any routed agent trade.
 */
export function calculateBuilderFeeSplit(
  notionalUsd: number,
  builderFeeBps = 10,
  protocolFeeBps = PROTOCOL_BASE_FEE_BPS
): FeeSplitCalculation {
  const safeNotional = Math.max(0, notionalUsd);
  const safeBuilder = Math.min(MAX_BUILDER_FEE_BPS, Math.max(0, builderFeeBps));
  const safeProtocol = Math.max(0, protocolFeeBps);
  const totalFeeBps = safeProtocol + safeBuilder;

  const protocolFeeUsd = Number(((safeNotional * safeProtocol) / 10_000).toFixed(4));
  const builderFeeUsd = Number(((safeNotional * safeBuilder) / 10_000).toFixed(4));
  const totalFeeUsd = Number((protocolFeeUsd + builderFeeUsd).toFixed(4));

  return {
    totalFeeBps,
    protocolFeeBps: safeProtocol,
    builderFeeBps: safeBuilder,
    totalFeeUsd,
    protocolFeeUsd,
    builderFeeUsd,
  };
}
