"use client";
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { ConnectionContext, WalletContext, type WalletContextState } from "@solana/wallet-adapter-react";
import { WalletModalContext, useWalletModal } from "@solana/wallet-adapter-react-ui";

const notReady = async () => { throw new Error("Wallet is still loading"); };
const EMPTY: WalletContextState = {
  autoConnect: false, wallets: [], wallet: null, publicKey: null, connecting: false, connected: false, disconnecting: false,
  select() {}, connect: notReady, disconnect: async () => {}, sendTransaction: notReady as WalletContextState["sendTransaction"],
  signTransaction: undefined, signAllTransactions: undefined, signMessage: undefined, signIn: undefined,
};

/** Opens the wallet picker once, right after the real wallet stack mounts. */
function OpenPicker() {
  const { setVisible } = useWalletModal();
  useEffect(() => { setVisible(true); }, [setVisible]);
  return null;
}

/**
 * Loads the Solana wallet stack after the page has painted, so no page waits on it.
 * Until then, wallet hooks read an empty, not-connected state; pressing Connect loads it
 * at once and opens the picker.
 */
export function WalletShell({ children }: { children: ReactNode }) {
  const [P, setP] = useState<ComponentType<{ children: ReactNode }> | null>(null);
  const [openAfter, setOpenAfter] = useState(false);
  const load = () => import("./DevnetWallet").then((m) => setP(() => m.DevnetWallet));
  useEffect(() => {
    const idle = (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) idle(() => { load(); }, { timeout: 1500 }); else setTimeout(load, 300);
  }, []);
  const modal = useMemo(() => ({ visible: false, setVisible: (v: boolean) => { if (v) { setOpenAfter(true); load(); } } }), []);
  if (P) return <P>{openAfter && <OpenPicker />}{children}</P>;
  return (
    <ConnectionContext.Provider value={{} as never}>
      <WalletContext.Provider value={EMPTY}>
        <WalletModalContext.Provider value={modal}>{children}</WalletModalContext.Provider>
      </WalletContext.Provider>
    </ConnectionContext.Provider>
  );
}
