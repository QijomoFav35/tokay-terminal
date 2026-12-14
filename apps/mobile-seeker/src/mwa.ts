import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import {
  transact,
  type Web3MobileWallet,
} from "@solana-mobile/mobile-wallet-adapter-protocol-web3js";
import { Buffer } from "buffer";

const APP_IDENTITY = {
  name: "SKIM Protocol",
  uri: "https://skim-protocol.vercel.app",
  icon: "favicon.ico",
};

export interface MwaAuthSession {
  publicKeyBase58: string;
  authToken: string;
}

/**
 * Authorizes Solana Mobile Wallet Adapter (Seed Vault on Seeker / Phantom / Solflare Mobile).
 */
export async function authorizeSeekerWallet(): Promise<MwaAuthSession> {
  return transact(async (wallet: Web3MobileWallet) => {
    const auth = await wallet.authorize({
      cluster: "mainnet-beta",
      identity: APP_IDENTITY,
    });
    const first = auth.accounts[0];
    if (!first) throw new Error("No Solana account returned by Seed Vault / MWA.");

    const pubkeyBytes = Buffer.from(first.address, "base64");
    const publicKeyBase58 = new PublicKey(pubkeyBytes).toBase58();
    return {
      publicKeyBase58,
      authToken: auth.auth_token,
    };
  });
}

/**
 * Signs and broadcasts a composed Atomic SKIM VersionedTransaction natively
 * through Solana Seeker's Seed Vault / Mobile Wallet Adapter.
 */
export async function signAndSendAtomicSkimViaMwa(
  transactionBase64: string,
  authToken?: string
): Promise<string> {
  return transact(async (wallet: Web3MobileWallet) => {
    if (authToken) {
      await wallet.reauthorize({
        auth_token: authToken,
        identity: APP_IDENTITY,
      });
    } else {
      await wallet.authorize({
        cluster: "mainnet-beta",
        identity: APP_IDENTITY,
      });
    }

    const txBytes = Buffer.from(transactionBase64, "base64");
    const vtx = VersionedTransaction.deserialize(txBytes);

    const signatures = await wallet.signAndSendTransactions({
      transactions: [vtx],
    });

    const sig = signatures[0];
    if (!sig) throw new Error("Seed Vault / MWA returned no transaction signature.");
    return sig;
  });
}
