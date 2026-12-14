"use client";

import { Connection, VersionedTransaction } from "@solana/web3.js";
import { useCallback, useEffect, useState } from "react";

const CONNECTED_FLAG_KEY = "skim_wallet_connected";

interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  publicKey?: { toBase58(): string };
  connect: (opts?: {
    onlyIfTrusted?: boolean;
  }) => Promise<{ publicKey?: { toBase58(): string } }>;
  disconnect: () => Promise<void>;
  signAndSendTransaction?: (
    tx: VersionedTransaction
  ) => Promise<{ signature: string } | string>;
  signTransaction?: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
}

declare global {
  interface Window {
    solana?: InjectedSolanaProvider;
    phantom?: { solana?: InjectedSolanaProvider };
    solflare?: InjectedSolanaProvider;
    backpack?: { solana?: InjectedSolanaProvider };
  }
}

function detectProvider(): {
  name: string;
  provider: InjectedSolanaProvider | null;
} {
  if (typeof window === "undefined") return { name: "", provider: null };
  if (window.phantom?.solana) {
    return { name: "Phantom", provider: window.phantom.solana };
  }
  if (window.solflare) {
    return { name: "Solflare", provider: window.solflare };
  }
  if (window.backpack?.solana) {
    return { name: "Backpack", provider: window.backpack.solana };
  }
  if (window.solana) {
    return {
      name: window.solana.isPhantom ? "Phantom" : "Solana Wallet",
      provider: window.solana,
    };
  }
  return { name: "", provider: null };
}

/**
 * Stock Port Playbook Section 2 wallet hook:
 * - Persists ONLY a boolean connected flag (never the raw address) to prevent UI flicker on refresh.
 * - Silently attempts trusted reconnect on mount with a 2.5s timeout fallback.
 */
export function useSolanaWallet() {
  const [address, setAddress] = useState<string | null>(null);
  const [walletName, setWalletName] = useState<string>("");
  const [connecting, setConnecting] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const { name, provider } = detectProvider();
    setWalletName(name);

    if (provider?.publicKey) {
      setAddress(provider.publicKey.toBase58());
      return;
    }

    const wasConnected =
      typeof window !== "undefined" &&
      window.localStorage.getItem(CONNECTED_FLAG_KEY) === "1";

    if (!wasConnected || !provider) return;

    let cancelled = false;
    setReconnecting(true);
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) setReconnecting(false);
    }, 2500);

    provider
      .connect({ onlyIfTrusted: true })
      .then((res) => {
        if (cancelled) return;
        const pubkey =
          res?.publicKey?.toBase58() ?? provider.publicKey?.toBase58() ?? null;
        if (pubkey) {
          setAddress(pubkey);
        } else {
          window.localStorage.removeItem(CONNECTED_FLAG_KEY);
        }
      })
      .catch(() => {
        if (!cancelled) {
          window.localStorage.removeItem(CONNECTED_FLAG_KEY);
        }
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (!cancelled) setReconnecting(false);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, []);

  const connect = useCallback(async () => {
    setError(null);
    const { name, provider } = detectProvider();
    if (!provider) {
      setError(
        "No Solana wallet detected. Install Phantom, Solflare, or open inside Solana Seeker."
      );
      return null;
    }
    setConnecting(true);
    try {
      const res = await provider.connect();
      const pubkey =
        res?.publicKey?.toBase58() ?? provider.publicKey?.toBase58() ?? null;
      setWalletName(name);
      setAddress(pubkey);
      if (pubkey && typeof window !== "undefined") {
        window.localStorage.setItem(CONNECTED_FLAG_KEY, "1");
      }
      return pubkey;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Wallet connection canceled");
      return null;
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    const { provider } = detectProvider();
    try {
      await provider?.disconnect();
    } catch {
      // ignore provider disconnect error
    }
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(CONNECTED_FLAG_KEY);
    }
    setAddress(null);
  }, []);

  const signAndSendBase64Vtx = useCallback(async (txBase64: string) => {
    const { provider } = detectProvider();
    if (!provider) {
      throw new Error("Connect a Solana wallet first.");
    }
    const rawBytes = Uint8Array.from(atob(txBase64), (c) => c.charCodeAt(0));
    const vtx = VersionedTransaction.deserialize(rawBytes);

    if (provider.signAndSendTransaction) {
      const res = await provider.signAndSendTransaction(vtx);
      return typeof res === "string" ? res : res.signature;
    }
    if (provider.signTransaction) {
      const signed = await provider.signTransaction(vtx);
      const rpcUrl =
        process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
        "https://api.mainnet-beta.solana.com";
      const connection = new Connection(rpcUrl, "confirmed");
      return await connection.sendRawTransaction(signed.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
    }
    throw new Error("Connected wallet does not support VersionedTransaction signing.");
  }, []);

  return {
    address,
    walletName,
    connecting,
    reconnecting,
    isConnectedVisual: Boolean(address) || reconnecting,
    error,
    connect,
    disconnect,
    signAndSendBase64Vtx,
  };
}
