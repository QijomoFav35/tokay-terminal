"use client";

import { Connection, Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "agentrail_burner_secret_v1";
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";

function loadOrCreateKeypair(): Keypair {
  if (typeof window === "undefined") {
    return Keypair.generate();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return Keypair.fromSecretKey(bs58.decode(raw));
    }
  } catch {
    // fall through to fresh generation
  }
  const fresh = Keypair.generate();
  try {
    window.localStorage.setItem(STORAGE_KEY, bs58.encode(fresh.secretKey));
  } catch {
    // ignore storage quota errors
  }
  return fresh;
}

export function useAgentKeypair() {
  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [solBalance, setSolBalance] = useState<number>(0);
  const [usdcBalance, setUsdcBalance] = useState<number>(0);
  const [loadingBalance, setLoadingBalance] = useState(false);

  useEffect(() => {
    setKeypair(loadOrCreateKeypair());
  }, []);

  const refreshBalances = useCallback(async (targetPubkey?: PublicKey) => {
    const pk = targetPubkey ?? keypair?.publicKey;
    if (!pk) return;
    setLoadingBalance(true);
    try {
      const res = await fetch(
        `/api/v1/agent/balance?wallet=${encodeURIComponent(pk.toBase58())}`
      ).catch(() => null);
      if (res?.ok) {
        const j = (await res.json()) as {
          solBalance?: number;
          usdcBalance?: number;
        };
        setSolBalance(Number(j.solBalance ?? 0));
        setUsdcBalance(Number(j.usdcBalance ?? 0));
      }
    } finally {
      setLoadingBalance(false);
    }
  }, [keypair]);

  useEffect(() => {
    if (keypair) {
      void refreshBalances(keypair.publicKey);
    }
  }, [keypair, refreshBalances]);

  const rotateKeypair = useCallback(() => {
    const fresh = Keypair.generate();
    try {
      window.localStorage.setItem(STORAGE_KEY, bs58.encode(fresh.secretKey));
    } catch {
      // ignore
    }
    setKeypair(fresh);
    setSolBalance(0);
    setUsdcBalance(0);
  }, []);

  const signAndSendBase64Vtx = useCallback(
    async (txBase64: string): Promise<string> => {
      if (!keypair) throw new Error("Agent keypair not initialized.");
      const bytes = Uint8Array.from(atob(txBase64), (c) => c.charCodeAt(0));
      const vtx = VersionedTransaction.deserialize(bytes);
      vtx.sign([keypair]);
      const conn = new Connection(PUBLIC_RPC, "confirmed");
      const sig = await conn.sendRawTransaction(vtx.serialize(), {
        skipPreflight: false,
        maxRetries: 2,
      });
      return sig;
    },
    [keypair]
  );

  return {
    agentPubkey: keypair?.publicKey.toBase58() ?? null,
    secretBase58: keypair ? bs58.encode(keypair.secretKey) : null,
    solBalance,
    usdcBalance,
    loadingBalance,
    refreshBalances: () => refreshBalances(),
    rotateKeypair,
    signAndSendBase64Vtx,
  };
}
