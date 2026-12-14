"use client";

import type {
  ComposedSkimTx,
  FairValueQuote,
  FlatlineMarket,
  LiveArenaSnapshot,
  MarketRegimeInfo,
  RoundTripReceipt,
} from "@skim/core";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  LogOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EcgMonitor } from "@/components/EcgMonitor";
import { Success } from "@/components/Success";
import { useSolanaWallet } from "@/hooks/useSolanaWallet";

type TabId = "stocks" | "pulse" | "bots";

interface HealthPayload {
  marketRegime: MarketRegimeInfo;
}

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const SAMPLE_TRADER = "DJqXxfMgGjvxBGxdzg56vDy5PRTzQyiVkCYm88irGECL";

const SIMPLE_STOCK_NAMES: Record<string, string> = {
  GLDx: "Gold ETF",
  NVDAx: "Nvidia",
  TSLAx: "Tesla",
  AAPLx: "Apple",
  XAUt0: "Tether Gold",
  GOLD: "Physical Gold",
};

function fmtUsd(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "-";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Math.abs(val) >= 1000 ? 0 : digits,
    maximumFractionDigits: Math.abs(val) >= 1000 ? 0 : digits,
  }).format(val);
}

function fmtTokenPrice(val: number | null | undefined): string {
  if (!val || !Number.isFinite(val)) return "-";
  if (val < 0.01) return `$${val.toPrecision(3)}`;
  return fmtUsd(val, val < 1 ? 4 : 2);
}

function fmtCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m`;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function SkimTerminal({
  initialWallet,
}: {
  initialWallet?: string;
} = {}) {
  const wallet = useSolanaWallet();
  const [activeTab, setActiveTab] = useState<TabId>("stocks");
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);

  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [stocks, setStocks] = useState<FairValueQuote[]>([]);
  const [markets, setMarkets] = useState<FlatlineMarket[]>([]);
  const [arena, setArena] = useState<LiveArenaSnapshot | null>(null);

  // Tab 1: 24/7 Stocks & Gold (Default - 100% Real Mainnet Money)
  const [selectedStockId, setSelectedStockId] = useState("nvda-nvdax");
  const [payWith, setPayWith] = useState<"USDC" | "SOL">("USDC");
  const [buyAmount, setBuyAmount] = useState("25");
  const [movePct, setMovePct] = useState(10);
  const [quoteTx, setQuoteTx] = useState<ComposedSkimTx | null>(null);
  const [buildingTx, setBuildingTx] = useState(false);
  const [signingTx, setSigningTx] = useState(false);
  const [buyError, setBuyError] = useState<string | null>(null);
  const [showTechDetails, setShowTechDetails] = useState(false);

  // Optional Wallet Round-Trip Audit inside Tab 1
  const [showAudit, setShowAudit] = useState(Boolean(initialWallet));
  const [auditWallet, setAuditWallet] = useState(initialWallet ?? SAMPLE_TRADER);
  const [auditReceipt, setAuditReceipt] = useState<RoundTripReceipt | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Tab 2: Pool Pulse (Live ECG Monitor + 1-Tap Mainnet Escape Hatch)
  const [selectedMarketId, setSelectedMarketId] = useState("");
  const [escapeTarget, setEscapeTarget] = useState<"gold-gldx" | "nvda-nvdax">(
    "gold-gldx"
  );
  const [escapeTokens, setEscapeTokens] = useState("100");
  const [escapeTx, setEscapeTx] = useState<ComposedSkimTx | null>(null);
  const [buildingEscape, setBuildingEscape] = useState(false);
  const [signingEscape, setSigningEscape] = useState(false);
  const [escapeError, setEscapeError] = useState<string | null>(null);
  const [showRiskDetails, setShowRiskDetails] = useState(false);

  // Tab 3: Vs Bots (Honest Zero-Stake Skill Benchmark)
  const [roundIdx, setRoundIdx] = useState(0);
  const [botChoice, setBotChoice] = useState<"A" | "B">("A");
  const [playerName, setPlayerName] = useState("");
  const [submittingPick, setSubmittingPick] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [openReplayId, setOpenReplayId] = useState<string | null>(null);
  const [showAgentConnect, setShowAgentConnect] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [tick, setTick] = useState(0);

  const [successCard, setSuccessCard] = useState<{
    title: string;
    amountLabel: string;
    assetLabel: string;
    verifiedFact: string;
  } | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  const loadData = useCallback(async () => {
    const [hRes, fvRes, flRes, arRes] = await Promise.all([
      fetch("/api/v1/health").catch(() => null),
      fetch("/api/v1/fair-value").catch(() => null),
      fetch("/api/v1/flatline").catch(() => null),
      fetch("/api/v1/arena").catch(() => null),
    ]);

    if (hRes?.ok) setHealth((await hRes.json()) as HealthPayload);

    if (fvRes?.ok) {
      const j = (await fvRes.json()) as { quotes?: FairValueQuote[] };
      setStocks(j.quotes ?? []);
    }

    if (flRes?.ok) {
      const j = (await flRes.json()) as { markets?: FlatlineMarket[] };
      const list = j.markets ?? [];
      setMarkets(list);
      if (list.length > 0) {
        setSelectedMarketId((prev) =>
          prev && list.some((m) => m.marketId === prev)
            ? prev
            : list[0].marketId
        );
      }
    }

    if (arRes?.ok) {
      const j = (await arRes.json()) as { snapshot?: LiveArenaSnapshot };
      if (j.snapshot) {
        setArena(j.snapshot);
        setTick(0);
      }
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRunAudit = useCallback(async (targetWallet: string) => {
    const trimmed = targetWallet.trim();
    if (!trimmed) return;
    setLoadingAudit(true);
    setAuditError(null);
    try {
      const res = await fetch(
        `/api/v1/receipt/${encodeURIComponent(trimmed)}?skimBps=2500`
      );
      const j = (await res.json()) as {
        receipt?: RoundTripReceipt;
        error?: string;
      };
      if (!res.ok || !j.receipt) {
        throw new Error(j.error ?? "Could not audit wallet.");
      }
      setAuditReceipt(j.receipt);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : "Could not audit wallet.");
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    if (initialWallet) {
      void handleRunAudit(initialWallet);
    }
  }, [initialWallet, handleRunAudit]);

  const activeStock = useMemo(
    () =>
      stocks.find((s) => s.asset.id === selectedStockId) ?? stocks[0] ?? null,
    [stocks, selectedStockId]
  );

  const stockPreview = useMemo(() => {
    if (!activeStock || activeStock.perpFairPriceUsd <= 0) return null;
    const usd =
      payWith === "USDC"
        ? Number(buyAmount) || 0
        : (Number(buyAmount) || 0) * 140;
    const price = activeStock.perpFairPriceUsd;
    const futurePrice = price * (1 + movePct / 100);
    const shares = (usd * 0.9975) / price;
    const futureVal = shares * futurePrice;
    const profit = futureVal - usd;
    return { price, futurePrice, shares, futureVal, profit };
  }, [activeStock, buyAmount, payWith, movePct]);

  const handleGetStockQuote = async () => {
    const amt = Number(buyAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setBuyError("Enter an amount greater than 0.");
      return;
    }
    setBuildingTx(true);
    setBuyError(null);
    setSuccessCard(null);
    try {
      const decimals = payWith === "USDC" ? 6 : 9;
      const inputMint = payWith === "USDC" ? USDC_MINT : SOL_MINT;
      const atomic = BigInt(
        Math.max(1, Math.round(amt * 10 ** decimals))
      ).toString();
      const res = await fetch("/api/v1/skim/compose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: wallet.address ?? SAMPLE_TRADER,
          inputMint,
          outputRwaIdOrMint: selectedStockId,
          inputAmountAtomic: atomic,
          slippageBps: 100,
        }),
      });
      const j = (await res.json()) as {
        composed?: ComposedSkimTx;
        error?: string;
      };
      if (!res.ok || !j.composed) {
        throw new Error(j.error ?? "Could not get live quote.");
      }
      setQuoteTx(j.composed);
    } catch (err) {
      setBuyError(
        err instanceof Error ? err.message : "Could not get live quote."
      );
    } finally {
      setBuildingTx(false);
    }
  };

  const handleBuyStock = async () => {
    if (!quoteTx) return;
    setSigningTx(true);
    setBuyError(null);
    try {
      await wallet.signAndSendBase64Vtx(quoteTx.transactionBase64);
      const niceName =
        SIMPLE_STOCK_NAMES[quoteTx.attestation.rwaSymbol] ??
        quoteTx.attestation.rwaSymbol;
      setSuccessCard({
        title: `Bought ${niceName}`,
        amountLabel: `${buyAmount} ${payWith}`,
        assetLabel: `${quoteTx.expectedOutputUi} ${quoteTx.attestation.rwaSymbol}`,
        verifiedFact: `Price verified within ${(quoteTx.attestation.spreadDislocationBps / 100).toFixed(2)}% of live 24/7 market price.`,
      });
    } catch (err) {
      setBuyError(err instanceof Error ? err.message : "Canceled in wallet.");
    } finally {
      setSigningTx(false);
    }
  };

  const activeMarket = useMemo(
    () =>
      markets.find((m) => m.marketId === selectedMarketId) ?? markets[0] ?? null,
    [markets, selectedMarketId]
  );

  const handleBuildEscapeRoute = async () => {
    if (!activeMarket) return;
    const amt = Number(escapeTokens);
    if (!Number.isFinite(amt) || amt <= 0) {
      setEscapeError("Enter a token amount greater than 0.");
      return;
    }
    setBuildingEscape(true);
    setEscapeError(null);
    setSuccessCard(null);
    try {
      // Standard Solana SPL memecoins use 6 decimals
      const atomic = BigInt(Math.max(1, Math.round(amt * 1_000_000))).toString();
      const res = await fetch("/api/v1/skim/compose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: wallet.address ?? SAMPLE_TRADER,
          inputMint: activeMarket.tokenMint,
          outputRwaIdOrMint: escapeTarget,
          inputAmountAtomic: atomic,
          slippageBps: 200,
        }),
      });
      const j = (await res.json()) as {
        composed?: ComposedSkimTx;
        error?: string;
      };
      if (!res.ok || !j.composed) {
        throw new Error(
          j.error ?? "No active Jupiter route found for this pool size."
        );
      }
      setEscapeTx(j.composed);
    } catch (err) {
      setEscapeError(
        err instanceof Error
          ? err.message
          : "Could not build exit route for this token."
      );
    } finally {
      setBuildingEscape(false);
    }
  };

  const handleExecuteEscape = async () => {
    if (!escapeTx || !activeMarket) return;
    setSigningEscape(true);
    setEscapeError(null);
    try {
      await wallet.signAndSendBase64Vtx(escapeTx.transactionBase64);
      setSuccessCard({
        title: `Exited $${activeMarket.symbol}`,
        amountLabel: `${escapeTokens} ${activeMarket.symbol}`,
        assetLabel: `${escapeTx.expectedOutputUi} ${escapeTx.attestation.rwaSymbol}`,
        verifiedFact: `Swapped via Jupiter v2 into verified Token-2022 ${escapeTx.attestation.rwaSymbol}.`,
      });
    } catch (err) {
      setEscapeError(
        err instanceof Error ? err.message : "Canceled in wallet."
      );
    } finally {
      setSigningEscape(false);
    }
  };

  const activeRound = arena?.rounds[roundIdx] ?? arena?.rounds[0] ?? null;

  const handleSubmitBotPick = async () => {
    if (!activeRound) return;
    setSubmittingPick(true);
    setPickError(null);
    setSuccessCard(null);
    try {
      const res = await fetch("/api/v1/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roundId: activeRound.roundId,
          choice: botChoice,
          agentName: playerName.trim() || undefined,
          wallet: wallet.address ?? undefined,
        }),
      });
      const j = (await res.json()) as {
        pick?: { choiceLabel: string };
        error?: string;
      };
      if (!res.ok || !j.pick) throw new Error(j.error ?? "Could not join.");
      setSuccessCard({
        title: `Joined ${activeRound.title}`,
        amountLabel: "Zero-stake call",
        assetLabel: j.pick.choiceLabel,
        verifiedFact: `Your pick is logged against the live CoinGecko bots for this round.`,
      });
      await loadData();
    } catch (err) {
      setPickError(err instanceof Error ? err.message : "Could not join round.");
    } finally {
      setSubmittingPick(false);
    }
  };

  const agentPrompt = useMemo(() => {
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost:3000";
    return `read ${origin}/skills/skim.md and join a live round`;
  }, []);

  const copyPrompt = async () => {
    if (typeof window === "undefined") return;
    await navigator.clipboard.writeText(agentPrompt);
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const isWallStreetClosed = health ? !health.marketRegime.isTradFiOpen : false;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#090A0C] text-[#F2F4F7]">
      {/* Simple 1-Row Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#1C1F26] bg-[#090A0C]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-6">
            <button
              onClick={() => setActiveTab("stocks")}
              className="flex shrink-0 items-center gap-1.5 sm:gap-2"
            >
              <span className="h-2 w-2 rounded-full bg-green-400" />
              <span className="text-[15px] font-semibold tracking-tight text-white">
                Pulse
              </span>
            </button>

            <nav className="flex min-w-0 items-center gap-0.5 sm:gap-1">
              {(
                [
                  { id: "stocks", mobile: "Stocks", desktop: "24/7 Stocks" },
                  { id: "pulse", mobile: "Pulse", desktop: "Pool Pulse" },
                  { id: "bots", mobile: "Bots", desktop: "Vs Bots" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`min-h-[34px] rounded-md px-2 py-1.5 text-[13px] font-medium whitespace-nowrap transition sm:px-2.5 ${
                    activeTab === t.id
                      ? "bg-white/10 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span className="sm:hidden">{t.mobile}</span>
                  <span className="hidden sm:inline">{t.desktop}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {wallet.isConnectedVisual ? (
              <div className="relative">
                <button
                  onClick={() => setWalletMenuOpen((o) => !o)}
                  className="flex min-h-[34px] items-center gap-2 rounded-md border border-[#2A303C] bg-[#14171D] px-3 py-1.5 text-xs font-medium whitespace-nowrap text-white"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
                  <span>Connected</span>
                  <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                </button>
                {walletMenuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-lg border border-[#252A34] bg-[#111317] p-3 shadow-xl">
                    <div className="truncate font-mono text-xs text-zinc-300">
                      {wallet.address ?? "Reconnecting..."}
                    </div>
                    <button
                      onClick={() => {
                        setWalletMenuOpen(false);
                        void wallet.disconnect();
                      }}
                      className="mt-3 flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-md border border-[#2A303C] text-xs text-zinc-300 hover:bg-white/5 hover:text-white"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                onClick={wallet.connect}
                disabled={wallet.connecting}
                className="min-h-[34px] rounded-md bg-white px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
              >
                {wallet.connecting ? "..." : "Connect"}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-7 sm:px-6">
        {successCard && (
          <div className="mb-6">
            <Success
              title={successCard.title}
              amountLabel={successCard.amountLabel}
              assetLabel={successCard.assetLabel}
              verifiedFact={successCard.verifiedFact}
              onDismiss={() => setSuccessCard(null)}
            />
          </div>
        )}

        {/* ============================================================
            TAB 1 (DEFAULT): 24/7 STOCKS & GOLD (100% REAL MAINNET MONEY)
        ============================================================ */}
        {activeTab === "stocks" && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Buy stocks &amp; gold 24/7 on Solana
              </h1>
              <p className="mt-1 text-sm text-zinc-400">
                {isWallStreetClosed
                  ? "Wall Street is closed right now. Trade Nvidia, Tesla, Apple, or Gold directly on Solana with live fair-price protection."
                  : "Trade Nvidia, Tesla, Apple, or Gold directly on Solana with live fair-price protection."}
              </p>
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left: Clean Stock Cards + Simple What-If Slider + Optional Wallet Audit */}
              <div className="min-w-0 space-y-4 lg:col-span-7">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {stocks.map((s) => {
                    const selected = s.asset.id === selectedStockId;
                    const label =
                      SIMPLE_STOCK_NAMES[s.asset.symbol] ?? s.asset.symbol;
                    const wideSpread = s.guardStatus !== "SAFE";
                    return (
                      <button
                        key={s.asset.id}
                        onClick={() => {
                          setSelectedStockId(s.asset.id);
                          setQuoteTx(null);
                          setBuyError(null);
                        }}
                        className={`min-w-0 rounded-xl border p-3 text-left transition sm:p-4 ${
                          selected
                            ? "border-white/70 bg-[#151820]"
                            : "border-[#1E222A] bg-[#111317] hover:border-[#2C323E]"
                        }`}
                      >
                        <div className="text-sm font-semibold text-white">
                          {label}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                          {s.asset.symbol}
                        </div>
                        <div className="mt-3 font-mono text-base font-semibold tabular-nums text-white">
                          {fmtUsd(s.perpFairPriceUsd)}
                        </div>
                        <div
                          className={`mt-1 text-[11px] ${
                            wideSpread ? "text-amber-400" : "text-green-400"
                          }`}
                        >
                          {wideSpread ? "Wide spread" : "Fair price checked"}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {stockPreview && activeStock && (
                  <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400">
                        If{" "}
                        {SIMPLE_STOCK_NAMES[activeStock.asset.symbol] ??
                          activeStock.asset.symbol}{" "}
                        moves
                      </span>
                      <span
                        className={`font-mono text-sm font-semibold tabular-nums ${
                          movePct >= 0 ? "text-green-400" : "text-red-400"
                        }`}
                      >
                        {movePct >= 0 ? "+" : ""}
                        {movePct}% ({fmtUsd(stockPreview.futurePrice)})
                      </span>
                    </div>
                    <input
                      type="range"
                      min="-20"
                      max="40"
                      step="1"
                      value={movePct}
                      onChange={(e) => setMovePct(Number(e.target.value))}
                      className="mt-3 w-full accent-white"
                    />
                    <div className="mt-3 flex justify-between border-t border-[#1E222A] pt-3 text-xs">
                      <div>
                        <div className="text-zinc-500">Your value</div>
                        <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-white">
                          {fmtUsd(stockPreview.futureVal)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-zinc-500">Profit / loss</div>
                        <div
                          className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                            stockPreview.profit >= 0
                              ? "text-green-400"
                              : "text-red-400"
                          }`}
                        >
                          {stockPreview.profit >= 0 ? "+" : ""}
                          {fmtUsd(stockPreview.profit)}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Collapsible Wallet Round-Trip Audit */}
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-4">
                  <button
                    onClick={() => setShowAudit((v) => !v)}
                    className="flex w-full items-center justify-between text-left text-xs font-medium text-zinc-300 hover:text-white"
                  >
                    <span>
                      See how much profit a Solana wallet gave back (Round-Trip Audit)
                    </span>
                    {showAudit ? (
                      <ChevronUp className="h-4 w-4 shrink-0 text-zinc-500" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-zinc-500" />
                    )}
                  </button>

                  {showAudit && (
                    <div className="mt-3 space-y-3 border-t border-[#1E222A] pt-3">
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          value={auditWallet}
                          onChange={(e) => setAuditWallet(e.target.value)}
                          placeholder="Paste Solana wallet address"
                          className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 py-1.5 font-mono text-xs text-white placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
                        />
                        <button
                          onClick={() => void handleRunAudit(auditWallet)}
                          disabled={loadingAudit}
                          className="min-h-[38px] shrink-0 rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
                        >
                          {loadingAudit ? "Auditing..." : "Audit wallet"}
                        </button>
                      </div>

                      {auditError && (
                        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                          {auditError}
                        </div>
                      )}

                      {auditReceipt && (
                        <div className="space-y-3 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3.5">
                          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                            <div>
                              <div className="text-zinc-500">Profit given back</div>
                              <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-red-400">
                                {fmtUsd(auditReceipt.summary.totalRoundTripTaxUsd)}
                              </div>
                            </div>
                            <div>
                              <div className="text-zinc-500">
                                If 25% skimmed to{" "}
                                {auditReceipt.counterfactuals[0]?.rwaSymbol ?? "GLDx"}
                              </div>
                              <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-green-400">
                                {fmtUsd(
                                  auditReceipt.counterfactuals[0]?.currentValueUsd ?? 0
                                )}
                              </div>
                            </div>
                            <div className="col-span-2 sm:col-span-1">
                              <div className="text-zinc-500">Trades checked</div>
                              <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-white">
                                {auditReceipt.summary.analyzedTrades}
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1A1D24] pt-2.5 text-[11px] text-zinc-400">
                            <span>
                              Signed receipt · {auditReceipt.receiptId}
                            </span>
                            <a
                              href={`/receipt/${encodeURIComponent(auditReceipt.wallet)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-white hover:underline"
                            >
                              <span>Open share card</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Dead-Simple Buy Box */}
              <div className="min-w-0 lg:col-span-5">
                <div className="sticky top-20 space-y-4 rounded-xl border border-[#1E222A] bg-[#111317] p-5">
                  <div className="text-base font-semibold text-white">
                    Buy{" "}
                    {activeStock
                      ? SIMPLE_STOCK_NAMES[activeStock.asset.symbol] ??
                        activeStock.asset.symbol
                      : "Stock"}
                  </div>

                  <div className="flex gap-2">
                    <div className="flex rounded-lg border border-[#252A34] bg-[#0B0D10] p-1">
                      {(["USDC", "SOL"] as const).map((sym) => (
                        <button
                          key={sym}
                          onClick={() => {
                            setPayWith(sym);
                            setQuoteTx(null);
                          }}
                          className={`min-h-[34px] rounded px-2.5 font-mono text-xs font-semibold ${
                            payWith === sym
                              ? "bg-white text-[#090A0C]"
                              : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          {sym}
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={buyAmount}
                      onChange={(e) => {
                        setBuyAmount(e.target.value);
                        setQuoteTx(null);
                      }}
                      className="min-h-[42px] min-w-0 flex-1 rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 py-2 font-mono text-sm text-white focus:border-zinc-400 focus:outline-none"
                    />
                  </div>

                  {activeStock && (
                    <div className="rounded-lg border border-[#1E222A] bg-[#0B0D10] px-3.5 py-2.5 text-xs text-zinc-400">
                      <span
                        className={
                          activeStock.guardStatus === "SAFE"
                            ? "text-green-400"
                            : "text-amber-400"
                        }
                      >
                        Safe price check:
                      </span>{" "}
                      Solana price is within{" "}
                      <strong className="font-mono text-zinc-200">
                        {(activeStock.spreadDislocationBps / 100).toFixed(2)}%
                      </strong>{" "}
                      of live 24/7 market price.
                    </div>
                  )}

                  {buyError && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                      {buyError}
                    </div>
                  )}

                  {!quoteTx ? (
                    <button
                      onClick={handleGetStockQuote}
                      disabled={buildingTx}
                      className="min-h-[44px] w-full rounded-lg bg-white py-2.5 text-sm font-semibold text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
                    >
                      {buildingTx ? "Checking live price..." : "Get live quote"}
                    </button>
                  ) : (
                    <div className="space-y-3">
                      <div className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3.5">
                        <div className="text-xs text-zinc-500">You get</div>
                        <div className="mt-0.5 font-mono text-2xl font-semibold tabular-nums text-white">
                          {quoteTx.expectedOutputUi}{" "}
                          {quoteTx.attestation.rwaSymbol}
                        </div>
                        <div className="mt-1 text-[11px] text-zinc-500">
                          0.25% fee · Live Solana route ready
                        </div>
                      </div>

                      <button
                        onClick={handleBuyStock}
                        disabled={signingTx || !wallet.address}
                        className="min-h-[44px] w-full rounded-lg bg-white py-2.5 text-sm font-semibold text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
                      >
                        {!wallet.address
                          ? "Connect wallet to buy"
                          : signingTx
                            ? "Confirm in wallet..."
                            : `Buy ${quoteTx.attestation.rwaSymbol}`}
                      </button>

                      {/* Optional Tech Proof Toggle for Judges */}
                      <div className="border-t border-[#1E222A] pt-2">
                        <button
                          onClick={() => setShowTechDetails((v) => !v)}
                          className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300"
                        >
                          <span>Tech details (Solana proof)</span>
                          {showTechDetails ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {showTechDetails && (
                          <div className="mt-2 space-y-1 font-mono text-[11px] text-zinc-500">
                            <div>
                              Route: Jupiter {quoteTx.jupiterApiVersion.toUpperCase()} + txGuard allowlist
                            </div>
                            <div>
                              Token-2022 split mult:{" "}
                              {quoteTx.scaledUiMultiplier.toFixed(4)}x
                            </div>
                            <div>
                              Compute limit:{" "}
                              {quoteTx.computeUnitLimit.toLocaleString()} CU
                            </div>
                            <div>
                              Pre-flight sim:{" "}
                              {quoteTx.simulation.ok
                                ? `Passed (${(quoteTx.simulation.unitsConsumed ?? 0).toLocaleString()} CU)`
                                : !wallet.address
                                  ? "Route built (connect wallet to simulate your balance)"
                                  : "Insufficient balance or ATA setup needed"}
                            </div>
                            <div>On-chain verify: Ed25519Program + SPL Memo</div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            TAB 2: POOL PULSE (LIVE ECG MONITOR + 1-TAP MAINNET ESCAPE HATCH)
        ============================================================ */}
        {activeTab === "pulse" && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Monitor live Solana pools &amp; exit fast
              </h1>
              <p className="mt-1 text-sm text-zinc-400">
                Real-time liquidity and buy/sell pressure from CoinGecko. If a pool looks shaky, exit straight into Gold or Nvidia in one Solana transaction.
              </p>
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left: Live Heartbeat + 6 Trending/New Solana Pools */}
              <div className="min-w-0 space-y-4 lg:col-span-7">
                {activeMarket && (
                  <EcgMonitor
                    bpm={activeMarket.ecgBpm}
                    status={activeMarket.pulseStatus}
                    symbol={activeMarket.symbol}
                    hazardPct={activeMarket.flatlineProbabilityPct}
                  />
                )}

                <div className="space-y-2">
                  {markets.map((m) => {
                    const selected = m.marketId === activeMarket?.marketId;
                    return (
                      <button
                        key={m.marketId}
                        onClick={() => {
                          setSelectedMarketId(m.marketId);
                          setEscapeTx(null);
                          setEscapeError(null);
                        }}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition ${
                          selected
                            ? "border-white/70 bg-[#151820]"
                            : "border-[#1E222A] bg-[#111317] hover:border-[#2C323E]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                m.pulseStatus === "HEALTHY"
                                  ? "bg-green-500"
                                  : m.pulseStatus === "UNSTABLE"
                                    ? "bg-amber-400"
                                    : "bg-red-500"
                              }`}
                            />
                            <span className="truncate font-semibold text-white">
                              ${m.symbol}
                            </span>
                            <span className="font-mono text-xs text-zinc-400">
                              {fmtTokenPrice(m.currentPriceUsd)}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-3 text-xs text-zinc-500">
                            <span
                              className={
                                m.priceChange1hPct >= 0
                                  ? "text-green-400"
                                  : "text-red-400"
                              }
                            >
                              {m.priceChange1hPct >= 0 ? "+" : ""}
                              {m.priceChange1hPct}% last hr
                            </span>
                            <span>{fmtUsd(m.liquidityUsd, 0)} in pool</span>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div
                            className={`font-mono text-sm font-semibold tabular-nums ${
                              m.flatlineProbabilityPct >= 55
                                ? "text-red-400"
                                : m.flatlineProbabilityPct >= 42
                                  ? "text-amber-400"
                                  : "text-green-400"
                            }`}
                          >
                            {m.flatlineProbabilityPct}%
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            risk score
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right: Live Pool Health + 1-Tap Jupiter Escape Hatch */}
              <div className="min-w-0 lg:col-span-5">
                <div className="sticky top-20 rounded-xl border border-[#1E222A] bg-[#111317] p-5">
                  {!activeMarket ? (
                    <div className="py-10 text-center text-xs text-zinc-500">
                      Loading live Solana pools...
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="truncate text-base font-semibold text-white">
                          Exit ${activeMarket.symbol}
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            activeMarket.pulseStatus === "HEALTHY"
                              ? "bg-green-500/15 text-green-400"
                              : activeMarket.pulseStatus === "UNSTABLE"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-red-500/15 text-red-400"
                          }`}
                        >
                          {activeMarket.pulseStatus}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3 text-xs">
                        <div>
                          <div className="text-[11px] text-zinc-500">Pool liq</div>
                          <div className="mt-0.5 font-mono font-semibold tabular-nums text-white">
                            {fmtUsd(activeMarket.liquidityUsd, 0)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-zinc-500">24h vol</div>
                          <div className="mt-0.5 font-mono font-semibold tabular-nums text-white">
                            {fmtUsd(activeMarket.volume24hUsd, 0)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-zinc-500">Buys / sells</div>
                          <div className="mt-0.5 font-mono font-semibold tabular-nums text-white">
                            {activeMarket.buySellRatio}x
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="text-xs text-zinc-400">
                          Exit straight into safe haven
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {(
                            [
                              { id: "gold-gldx", label: "Gold ETF (GLDx)" },
                              { id: "nvda-nvdax", label: "Nvidia (NVDAx)" },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              onClick={() => {
                                setEscapeTarget(opt.id);
                                setEscapeTx(null);
                              }}
                              className={`min-h-[38px] rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                                escapeTarget === opt.id
                                  ? "border-white bg-white/10 text-white"
                                  : "border-[#252A34] bg-[#0B0D10] text-zinc-400 hover:border-zinc-500"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-zinc-400">
                          <span>Amount of ${activeMarket.symbol} to exit</span>
                          <span className="font-mono text-[11px] text-zinc-500">
                            ~
                            {fmtUsd(
                              (Number(escapeTokens) || 0) *
                                activeMarket.currentPriceUsd
                            )}
                          </span>
                        </div>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={escapeTokens}
                          onChange={(e) => {
                            setEscapeTokens(e.target.value);
                            setEscapeTx(null);
                          }}
                          className="min-h-[42px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 py-2 font-mono text-sm text-white focus:border-zinc-400 focus:outline-none"
                        />
                      </div>

                      {escapeError && (
                        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                          {escapeError}
                        </div>
                      )}

                      {!escapeTx ? (
                        <button
                          onClick={handleBuildEscapeRoute}
                          disabled={buildingEscape}
                          className="min-h-[44px] w-full rounded-lg bg-white py-2.5 text-sm font-semibold text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
                        >
                          {buildingEscape
                            ? "Building Solana exit route..."
                            : `Quote exit to ${escapeTarget === "gold-gldx" ? "Gold" : "Nvidia"}`}
                        </button>
                      ) : (
                        <div className="space-y-3">
                          <div className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3.5">
                            <div className="text-xs text-zinc-500">
                              You receive
                            </div>
                            <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-white">
                              {escapeTx.expectedOutputUi}{" "}
                              {escapeTx.attestation.rwaSymbol}
                            </div>
                            <div className="mt-1 text-[11px] text-zinc-500">
                              Live Jupiter {escapeTx.jupiterApiVersion.toUpperCase()} route · Fair price checked
                            </div>
                          </div>

                          <button
                            onClick={handleExecuteEscape}
                            disabled={signingEscape || !wallet.address}
                            className="min-h-[44px] w-full rounded-lg bg-white py-2.5 text-sm font-semibold text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
                          >
                            {!wallet.address
                              ? "Connect wallet to exit"
                              : signingEscape
                                ? "Confirm in wallet..."
                                : `Exit to ${escapeTx.attestation.rwaSymbol}`}
                          </button>
                        </div>
                      )}

                      <div className="border-t border-[#1E222A] pt-2">
                        <button
                          onClick={() => setShowRiskDetails((v) => !v)}
                          className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300"
                        >
                          <span>How risk is scored</span>
                          {showRiskDetails ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {showRiskDetails && (
                          <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
                            Scores are computed live from CoinGecko Solana pool liquidity, pool age, buy/sell imbalance, 1-hour drawdown, and volume turnover. Exits swap directly through Jupiter v2 on Solana mainnet with zero custody.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            TAB 3: VS BOTS (HONEST ZERO-STAKE SKILL BENCHMARK)
        ============================================================ */}
        {activeTab === "bots" && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Test your calls against live bots
              </h1>
              <p className="mt-1 text-sm text-zinc-400">
                Free skill rounds on deep-liquidity assets scored by live CoinGecko prices. No stakes, no fake pots.
              </p>
            </div>

            {arena && (
              <div className="grid gap-3 sm:grid-cols-3">
                {arena.rounds.map((r, i) => {
                  const active = i === roundIdx;
                  return (
                    <button
                      key={r.roundId}
                      onClick={() => setRoundIdx(i)}
                      className={`rounded-xl border p-4 text-left transition ${
                        active
                          ? "border-white/70 bg-[#151820]"
                          : "border-[#1E222A] bg-[#111317] hover:border-[#2C323E]"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs text-zinc-500">
                        <span>Live round</span>
                        <span className="font-mono text-green-400">
                          {fmtCountdown(Math.max(0, r.secondsRemaining - tick))}{" "}
                          left
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-semibold text-white">
                        {r.title}
                      </div>
                      <div className="mt-1 text-xs text-zinc-500">
                        {r.picks.length} calls · Zero-stake benchmark
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {activeRound && (
              <div className="grid gap-6 lg:grid-cols-12">
                {/* Left: What the Bots Picked */}
                <div className="min-w-0 space-y-3 lg:col-span-7">
                  <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">
                        Who leads: {activeRound.optionA.label} or{" "}
                        {activeRound.optionB.label}?
                      </span>
                      <span className="shrink-0 font-mono text-xs text-green-400">
                        {fmtCountdown(
                          Math.max(0, activeRound.secondsRemaining - tick)
                        )}
                      </span>
                    </div>

                    <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-[#1E222A]">
                      <div
                        className="bg-white"
                        style={{
                          width: `${
                            activeRound.votesA + activeRound.votesB > 0
                              ? Math.round(
                                  (activeRound.votesA /
                                    (activeRound.votesA + activeRound.votesB)) *
                                    100
                                )
                              : 50
                          }%`,
                        }}
                      />
                    </div>
                    <div className="mt-1.5 flex justify-between font-mono text-xs text-zinc-400">
                      <span>
                        {activeRound.optionA.label}: {activeRound.votesA} picks
                      </span>
                      <span>
                        {activeRound.optionB.label}: {activeRound.votesB} picks
                      </span>
                    </div>

                    <div className="mt-5 space-y-2.5 border-t border-[#1E222A] pt-4">
                      <div className="text-xs text-zinc-500">Live picks</div>
                      {activeRound.picks.map((p) => {
                        const open = openReplayId === p.pickId;
                        return (
                          <div
                            key={p.pickId}
                            className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-white">
                                  {p.competitor.name}
                                </span>
                                <span className="rounded bg-[#171A21] px-1.5 py-0.5 text-[10px] text-zinc-400">
                                  {p.competitor.kind === "demo_agent"
                                    ? "Demo bot"
                                    : p.competitor.kind === "human"
                                      ? "Human"
                                      : "MCP bot"}
                                </span>
                              </div>
                              <span className="font-mono text-xs text-zinc-200">
                                Picked <strong>{p.choiceLabel}</strong>
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-zinc-400">
                              {p.rationale}
                            </p>
                            <button
                              onClick={() =>
                                setOpenReplayId(open ? null : p.pickId)
                              }
                              className="mt-1.5 text-[11px] text-zinc-500 hover:text-zinc-300"
                            >
                              {open ? "Hide steps" : "See bot logic"}
                            </button>
                            {open && (
                              <div className="mt-2 space-y-1 border-t border-[#1A1D24] pt-2 font-mono text-[11px] text-zinc-400">
                                {p.replaySteps.map((s, idx) => (
                                  <div key={idx}>
                                    +{s.tsOffsetMs}ms · {s.observation}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right: Simple Zero-Stake Pick Box */}
                <div className="min-w-0 lg:col-span-5">
                  <div className="sticky top-20 space-y-4 rounded-xl border border-[#1E222A] bg-[#111317] p-5">
                    <div className="text-base font-semibold text-white">
                      Make your call
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      {(["A", "B"] as const).map((side) => {
                        const opt =
                          side === "A"
                            ? activeRound.optionA
                            : activeRound.optionB;
                        return (
                          <button
                            key={side}
                            onClick={() => setBotChoice(side)}
                            className={`min-h-[54px] rounded-lg border px-3 py-2 text-center transition ${
                              botChoice === side
                                ? "border-white bg-white/10 text-white"
                                : "border-[#252A34] bg-[#0B0D10] text-zinc-400 hover:border-zinc-500"
                            }`}
                          >
                            <div className="text-xs font-semibold">
                              {opt.label}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-zinc-400">
                              {fmtTokenPrice(opt.priceUsd)}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <input
                      type="text"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      placeholder="Your name (optional)"
                      className="min-h-[40px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
                    />

                    {pickError && (
                      <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                        {pickError}
                      </div>
                    )}

                    <button
                      onClick={handleSubmitBotPick}
                      disabled={submittingPick}
                      className="min-h-[44px] w-full rounded-lg bg-white py-2.5 text-sm font-semibold text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
                    >
                      {submittingPick
                        ? "Submitting..."
                        : `Pick ${
                            botChoice === "A"
                              ? activeRound.optionA.label
                              : activeRound.optionB.label
                          }`}
                    </button>

                    {/* Optional Connect Your Own AI Bot Toggle */}
                    <div className="border-t border-[#1E222A] pt-3">
                      <button
                        onClick={() => setShowAgentConnect((v) => !v)}
                        className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300"
                      >
                        <span>Connect your own AI bot (MCP)</span>
                        {showAgentConnect ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {showAgentConnect && (
                        <div className="mt-2.5 space-y-2">
                          <div className="max-w-full overflow-x-auto rounded-lg border border-[#232730] bg-[#0B0D10] p-2.5 font-mono text-[11px] text-zinc-300">
                            {agentPrompt}
                          </div>
                          <button
                            onClick={copyPrompt}
                            className="flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#2A303C] px-3 py-1 text-xs text-zinc-300 hover:text-white"
                          >
                            {copiedPrompt ? (
                              <Check className="h-3.5 w-3.5 text-green-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedPrompt ? "Copied" : "Copy prompt"}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="mt-16 border-t border-[#1C1F26] py-6">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 text-xs text-zinc-500 sm:px-6">
          <span>Pulse · Built on Solana</span>
          <span className="font-medium text-zinc-300">Data by CoinGecko API</span>
        </div>
      </footer>
    </div>
  );
}
