import { PublicKey } from "@solana/web3.js";
import { withSolanaRpcFallback } from "./rpc.js";
import type {
  Token2022ExtensionSummary,
  Token2022MintState,
  TokenProgramKind,
} from "./types.js";

export const SPL_TOKEN_PROGRAM_ID =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/**
 * SPL Token-2022 Extension Type IDs per official solana-program-library/token/program-2022.
 * Critically includes Type 1 (TransferFeeConfig) and Type 25 (ScaledUiAmountConfig),
 * used by Solana Token-2022 tokenized equities (xStocks) to apply stock splits & corporate actions.
 */
const EXTENSION_NAMES: Record<number, string> = {
  0: "Uninitialized",
  1: "TransferFeeConfig",
  2: "TransferFeeAmount",
  3: "MintCloseAuthority",
  4: "ConfidentialTransferMint",
  5: "ConfidentialTransferAccount",
  6: "DefaultAccountState",
  7: "ImmutableOwner",
  8: "MemoTransfer",
  9: "NonTransferable",
  10: "InterestBearingConfig",
  11: "CpiGuard",
  12: "PermanentDelegate",
  13: "NonTransferableAccount",
  14: "TransferHook",
  15: "TransferHookAccount",
  16: "ConfidentialTransferFeeConfig",
  17: "ConfidentialTransferFeeAmount",
  18: "MetadataPointer",
  19: "TokenMetadata",
  20: "GroupPointer",
  21: "TokenGroup",
  22: "GroupMemberPointer",
  23: "TokenGroupMember",
  24: "ConfidentialMintBurn",
  25: "ScaledUiAmountConfig",
  26: "PausableConfig",
  27: "PausableAccount",
};

const MINT_BASE_SIZE = 82;
const TOKEN_2022_ACCOUNT_TYPE_OFFSET = 165;
const TOKEN_2022_TLV_START = 166;

function readPubkey(buf: Uint8Array, offset: number): string {
  return new PublicKey(buf.subarray(offset, offset + 32)).toBase58();
}

function readU16LE(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8);
}

function readU32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function readU64LE(buf: Uint8Array, offset: number): bigint {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 8);
  return view.getBigUint64(0, true);
}

function readI64LE(buf: Uint8Array, offset: number): bigint {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 8);
  return view.getBigInt64(0, true);
}

function readF64LE(buf: Uint8Array, offset: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 8);
  return view.getFloat64(0, true);
}

/**
 * Pure binary decoder for SPL Token & Token-2022 Mint accounts.
 * Parses base Mint fields + Token-2022 TLV extensions including ScaledUiAmountConfig (type 25)
 * and TransferFeeConfig (type 1).
 */
export function decodeSolanaMintBuffer(
  mintAddress: string,
  ownerProgram: string,
  data: Uint8Array,
  nowUnixSec = Math.floor(Date.now() / 1000)
): Token2022MintState {
  const programKind: TokenProgramKind | "unknown" =
    ownerProgram === TOKEN_2022_PROGRAM_ID
      ? "token-2022"
      : ownerProgram === SPL_TOKEN_PROGRAM_ID
        ? "spl-token"
        : "unknown";

  if (data.length < MINT_BASE_SIZE) {
    return {
      mint: mintAddress,
      exists: false,
      ownerProgram,
      programKind,
      decimals: 0,
      rawSupply: "0",
      uiSupply: 0,
      mintAuthority: null,
      freezeAuthority: null,
      scaledUiMultiplier: 1,
      scaledUiPendingMultiplier: null,
      scaledUiPendingEffectiveAt: null,
      transferFeeBps: 0,
      extensions: [],
      fetchedAt: nowUnixSec,
    };
  }

  // SPL Mint layout (82 bytes):
  // [0..4]   mintAuthorityOption (u32)
  // [4..36]  mintAuthority (Pubkey)
  // [36..44] supply (u64)
  // [44]     decimals (u8)
  // [45]     isInitialized (u8)
  // [46..50] freezeAuthorityOption (u32)
  // [50..82] freezeAuthority (Pubkey)
  const mintAuthorityOption = readU32LE(data, 0);
  const mintAuthority =
    mintAuthorityOption === 1 ? readPubkey(data, 4) : null;
  const rawSupply = readU64LE(data, 36);
  const decimals = data[44];
  const freezeAuthorityOption = readU32LE(data, 46);
  const freezeAuthority =
    freezeAuthorityOption === 1 ? readPubkey(data, 50) : null;

  let scaledUiMultiplier = 1;
  let scaledUiPendingMultiplier: number | null = null;
  let scaledUiPendingEffectiveAt: number | null = null;
  let transferFeeBps = 0;
  const extensions: Token2022ExtensionSummary[] = [];

  // Parse Token-2022 TLV extensions starting at byte 166 (AccountType byte 165 == 1 for Mint)
  if (
    programKind === "token-2022" &&
    data.length > TOKEN_2022_TLV_START &&
    data[TOKEN_2022_ACCOUNT_TYPE_OFFSET] === 1
  ) {
    let offset = TOKEN_2022_TLV_START;
    while (offset + 4 <= data.length) {
      const typeId = readU16LE(data, offset);
      const length = readU16LE(data, offset + 2);
      offset += 4;

      if (typeId === 0) {
        // Uninitialized padding terminator
        break;
      }
      if (offset + length > data.length) {
        break;
      }

      const payload = data.subarray(offset, offset + length);
      extensions.push({
        typeId,
        name: EXTENSION_NAMES[typeId] ?? `Extension_${typeId}`,
        byteLength: length,
      });

      // Type 1: TransferFeeConfig (108 bytes)
      // [0..32]  transferFeeConfigAuthority
      // [32..64] withdrawWithheldAuthority
      // [64..72] withheldAmount (u64)
      // [72..90] olderTransferFee: { epoch: u64 (8), maximumFee: u64 (8), transferFeeBasisPoints: u16 (2) }
      // [90..108] newerTransferFee: { epoch: u64 (8), maximumFee: u64 (8), transferFeeBasisPoints: u16 (2) }
      if (typeId === 1 && payload.length >= 108) {
        const newerBps = readU16LE(payload, 106);
        const olderBps = readU16LE(payload, 88);
        transferFeeBps = newerBps || olderBps;
      }

      // Type 25: ScaledUiAmountConfig (56 bytes)
      // [0..32]  authority (OptionalNonZeroPubkey)
      // [32..40] multiplier (f64 LE)
      // [40..48] newMultiplierEffectiveTimestamp (i64 LE)
      // [48..56] newMultiplier (f64 LE)
      if (typeId === 25 && payload.length >= 56) {
        const baseMult = readF64LE(payload, 32);
        const effectiveTs = Number(readI64LE(payload, 40));
        const newMult = readF64LE(payload, 48);

        if (Number.isFinite(baseMult) && baseMult > 0) {
          if (
            Number.isFinite(newMult) &&
            newMult > 0 &&
            effectiveTs > 0 &&
            nowUnixSec >= effectiveTs
          ) {
            scaledUiMultiplier = newMult;
          } else {
            scaledUiMultiplier = baseMult;
            if (
              Number.isFinite(newMult) &&
              newMult > 0 &&
              effectiveTs > nowUnixSec
            ) {
              scaledUiPendingMultiplier = newMult;
              scaledUiPendingEffectiveAt = effectiveTs;
            }
          }
        }
      }

      offset += length;
    }
  }

  const rawUi = Number(rawSupply) / Math.pow(10, decimals);
  const uiSupply = rawUi * scaledUiMultiplier;

  return {
    mint: mintAddress,
    exists: true,
    ownerProgram,
    programKind,
    decimals,
    rawSupply: rawSupply.toString(),
    uiSupply,
    mintAuthority,
    freezeAuthority,
    scaledUiMultiplier,
    scaledUiPendingMultiplier,
    scaledUiPendingEffectiveAt,
    transferFeeBps,
    extensions,
    fetchedAt: nowUnixSec,
  };
}

const mintStateCache = new Map<
  string,
  { value: Token2022MintState; expiresAt: number }
>();

/**
 * Fetches live Solana RPC account state for a mint and decodes SPL / Token-2022 extensions.
 */
export async function fetchToken2022MintState(
  rpcUrl: string,
  mintAddress: string,
  ttlMs = 60_000
): Promise<Token2022MintState> {
  const now = Date.now();
  const cached = mintStateCache.get(mintAddress);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const pubkey = new PublicKey(mintAddress);
  const { result: info } = await withSolanaRpcFallback(
    `getAccountInfo:${mintAddress.slice(0, 6)}`,
    (connection) => connection.getAccountInfo(pubkey, "confirmed"),
    rpcUrl
  );

  if (!info) {
    const missing: Token2022MintState = {
      mint: mintAddress,
      exists: false,
      ownerProgram: "",
      programKind: "unknown",
      decimals: 0,
      rawSupply: "0",
      uiSupply: 0,
      mintAuthority: null,
      freezeAuthority: null,
      scaledUiMultiplier: 1,
      scaledUiPendingMultiplier: null,
      scaledUiPendingEffectiveAt: null,
      transferFeeBps: 0,
      extensions: [],
      fetchedAt: Math.floor(now / 1000),
    };
    return missing;
  }

  const decoded = decodeSolanaMintBuffer(
    mintAddress,
    info.owner.toBase58(),
    new Uint8Array(info.data),
    Math.floor(now / 1000)
  );
  mintStateCache.set(mintAddress, { value: decoded, expiresAt: now + ttlMs });
  return decoded;
}

/**
 * Converts a raw token amount into split-adjusted UI amount using Token-2022 ScaledUiAmount multiplier.
 */
export function applyScaledUiAmount(
  rawAtomic: bigint | string | number,
  decimals: number,
  scaledUiMultiplier = 1
): number {
  const num = typeof rawAtomic === "bigint" ? Number(rawAtomic) : Number(rawAtomic);
  if (!Number.isFinite(num)) return 0;
  return (num / Math.pow(10, decimals)) * (scaledUiMultiplier > 0 ? scaledUiMultiplier : 1);
}
