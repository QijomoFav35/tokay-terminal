import { createHash } from "node:crypto";
import bs58 from "bs58";
import nacl from "tweetnacl";

export interface AttestationKeypair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  publicKeyBase58: string;
  publicKeyHex: string;
}

let cachedKeypair: AttestationKeypair | null = null;

/**
 * Loads or deterministically derives the Ed25519 attestation signer keypair.
 * Production deployments set SKIM_ATTESTATION_SEED_HEX (64 hex chars = 32-byte seed).
 */
export function getAttestationKeypair(seedHexOverride?: string): AttestationKeypair {
  if (!seedHexOverride && cachedKeypair) {
    return cachedKeypair;
  }

  const rawHex = (
    seedHexOverride ??
    process.env.SKIM_ATTESTATION_SEED_HEX ??
    ""
  ).trim();

  let seed: Uint8Array;
  if (/^[0-9a-fA-F]{64}$/.test(rawHex)) {
    seed = Uint8Array.from(Buffer.from(rawHex, "hex"));
  } else {
    // Deterministic dev fallback seed derived from protocol domain string
    seed = Uint8Array.from(
      createHash("sha256")
        .update("skim-protocol:ed25519-oracle-attestation:v1")
        .digest()
    );
  }

  const kp = nacl.sign.keyPair.fromSeed(seed);
  const result: AttestationKeypair = {
    publicKey: kp.publicKey,
    secretKey: kp.secretKey,
    publicKeyBase58: bs58.encode(kp.publicKey),
    publicKeyHex: Buffer.from(kp.publicKey).toString("hex"),
  };

  if (!seedHexOverride) {
    cachedKeypair = result;
  }
  return result;
}

/**
 * Deterministic canonical JSON hashing (sorted object keys recursively) using SHA-256.
 */
export function sha256Canonical(value: unknown): string {
  const canonical = canonicalStringify(value);
  return createHash("sha256").update(canonical).digest("hex");
}

export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`)
    .join(",")}}`;
}

/**
 * Signs an arbitrary UTF-8 message with Ed25519 detached signature.
 * Exact binary format verified by Solana's native Ed25519Program precompile.
 */
export function signEd25519Message(
  message: string,
  seedHexOverride?: string
): {
  messageBytes: Uint8Array;
  messageHex: string;
  signatureBytes: Uint8Array;
  signatureHex: string;
  signerPubkeyBase58: string;
  signerPubkeyHex: string;
} {
  const kp = getAttestationKeypair(seedHexOverride);
  const messageBytes = new Uint8Array(Buffer.from(message, "utf8"));
  const signatureBytes = nacl.sign.detached(messageBytes, kp.secretKey);
  return {
    messageBytes,
    messageHex: Buffer.from(messageBytes).toString("hex"),
    signatureBytes,
    signatureHex: Buffer.from(signatureBytes).toString("hex"),
    signerPubkeyBase58: kp.publicKeyBase58,
    signerPubkeyHex: kp.publicKeyHex,
  };
}

/**
 * Independently verifies an Ed25519 signature over a UTF-8 message.
 */
export function verifyEd25519Message(
  message: string,
  signatureHex: string,
  signerPubkeyBase58: string
): boolean {
  try {
    const messageBytes = new Uint8Array(Buffer.from(message, "utf8"));
    const signatureBytes = new Uint8Array(Buffer.from(signatureHex, "hex"));
    const publicKeyBytes = bs58.decode(signerPubkeyBase58);
    return nacl.sign.detached.verify(messageBytes, signatureBytes, publicKeyBytes);
  } catch {
    return false;
  }
}
