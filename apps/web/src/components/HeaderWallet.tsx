"use client";
import { useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { DEVNET } from "@tokay/options/devnet";


/** Top-right wallet: Connect, or the connected wallet with its test USDC balance (refreshed every 20 s). */
export function HeaderWallet() {
  const { connection } = useConnection();
  const { publicKey, connected, disconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const [bal, setBal] = useState<number | null>(null);
  useEffect(() => {
    if (!publicKey) { setBal(null); return; }
    const load = () => import("@solana/web3.js").then(({ PublicKey }) => connection.getParsedTokenAccountsByOwner(publicKey, { mint: new PublicKey(DEVNET.testUsdcMint) })).then((r) => setBal(r.value.reduce((a, x) => a + Number(x.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0))).catch(() => setBal(0));
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [publicKey, connection]);
  if (!connected || !publicKey) return <button className="tk-trade" onClick={() => setVisible(true)}><span className="tk-long">Connect wallet</span><span className="tk-short">Connect</span></button>;
  const k = publicKey.toBase58();
  return (
    <button className="tk-wallet" onClick={() => disconnect()} title="Disconnect">
      <span className="tabular-nums">{bal === null ? "…" : bal.toLocaleString("en-US", { maximumFractionDigits: 2 })} USDC</span>
      <span className="tk-wallet-key">{k.slice(0, 4)}…{k.slice(-4)}</span>
    </button>
  );
}
