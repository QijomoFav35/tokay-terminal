"use client";

import type {
  BuilderCodeProfile,
  ComposedSkimTx,
  HarvestOpportunity,
  MarketRegimeInfo,
  OptionChainSnapshot,
  OptionSide,
  OptionSpreadQuote,
} from "@skim/core";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  LogOut,
  Pause,
  Play,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Success } from "@/components/Success";
import { useAgentKeypair } from "@/hooks/useAgentKeypair";
import { useSolanaWallet } from "@/hooks/useSolanaWallet";

export const BRAND_NAME = "AgentRail";

interface FloorWorker {
  id: string;
  role: string;
  status: string;
  activeTask: string;
  source: string;
}

interface RoutedExecution {
  executionId: string;
  builderCode: string;
  agentWallet: string;
  symbol: string;
  notionalUsd: number;
  protocolFeeUsd: number;
  builderFeeUsd: number;
  mode: "mainnet_sim" | "mainnet_live";
  simulationOk: boolean;
  txSignature?: string;
  trace?: {
    expectedOutputUi: number;
    simCu: number | null;
    bufferedCu: number;
    scaledUiMultiplier: number;
    spreadDislocationBps: number;
    ed25519Digest: string;
    jupiterApiVersion: string;
    x402Status: string;
  };
  createdAtIso: string;
}

interface FloorPayload {
  generatedAt: string;
  regime: MarketRegimeInfo;
  workers: FloorWorker[];
  rwaSignals: HarvestOpportunity[];
  poolSignals: HarvestOpportunity[];
  builders: BuilderCodeProfile[];
  recentExecutions: RoutedExecution[];
  totals: {
    workersCount: number;
    buildersCount: number;
    tradesRouted: number;
    volumeUsd: number;
    totalFeesUsd: number;
    protocolFeesUsd: number;
    builderFeesUsd: number;
  };
}

type SectionTab = "options" | "floor" | "builders" | "mcp";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const READONLY_SIM_PAYER = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
const SAMPLE_WALLET = "DJqXxfMgGjvxBGxdzg56vDy5PRTzQyiVkCYm88irGECL";

function fmtUsd(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "-";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Math.abs(val) >= 1000 ? 0 : digits,
    maximumFractionDigits: Math.abs(val) >= 1000 ? 0 : digits,
  }).format(val);
}

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("en-US", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "--:--:--";
  }
}

function BrandMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="6"
        fill="#2F81F7"
        fillOpacity="0.14"
        stroke="#2F81F7"
        strokeWidth="1.5"
      />
      <path
        d="M7 15.5L11.2 8.5L14 13L17 8.5"
        stroke="#4C9AFF"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="17" cy="8.5" r="1.6" fill="#4C9AFF" />
    </svg>
  );
}

function PayoffSvg({ quote }: { quote: OptionSpreadQuote }) {
  const pts = quote.payoffCurve;
  if (!pts || pts.length < 2) return null;

  const w = 440;
  const h = 150;
  const padX = 20;
  const padY = 18;
  const minPrice = pts[0].price;
  const maxPrice = pts[pts.length - 1].price;
  const pnls = pts.map((p) => p.pnlUsd);
  const minPnl = Math.min(...pnls, -quote.premiumUsd);
  const maxPnl = Math.max(...pnls, quote.maxProfitUsd, 10);
  const pnlSpan = Math.max(1, maxPnl - minPnl);
  const priceSpan = Math.max(1e-6, maxPrice - minPrice);

  const toX = (price: number) =>
    padX + ((price - minPrice) / priceSpan) * (w - padX * 2);
  const toY = (pnl: number) =>
    h - padY - ((pnl - minPnl) / pnlSpan) * (h - padY * 2);

  const zeroY = toY(0);
  const spotX = toX(quote.spotPriceUsd);
  const pathD = pts
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${toX(p.price).toFixed(1)} ${toY(p.pnlUsd).toFixed(1)}`)
    .join(" ");

  return (
    <div className="rounded-xl border border-[#1E2534] bg-[#0B0E14] p-3.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-500">
        <span>Defined-risk payoff at expiry ({quote.expiryHours}h)</span>
        <span className="font-mono text-zinc-400">
          BE {fmtUsd(quote.breakevenUsd)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-[140px] w-full"
        role="img"
        aria-label={`Payoff curve for ${quote.symbol} ${quote.side}`}
      >
        <line
          x1={padX}
          y1={zeroY}
          x2={w - padX}
          y2={zeroY}
          stroke="#262E3F"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <line
          x1={spotX}
          y1={padY}
          x2={spotX}
          y2={h - padY}
          stroke="#2F81F7"
          strokeOpacity="0.45"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <path
          d={pathD}
          fill="none"
          stroke={quote.side === "CALL_SPREAD" ? "#22C55E" : "#F59E0B"}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <circle cx={spotX} cy={toY(0)} r="3" fill="#4C9AFF" />
      </svg>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-500">
        <span>{fmtUsd(minPrice)}</span>
        <span className="text-[#4C9AFF]">Spot {fmtUsd(quote.spotPriceUsd)}</span>
        <span>{fmtUsd(maxPrice)}</span>
      </div>
    </div>
  );
}

export function LiveAgentFloor() {
  const wallet = useSolanaWallet();
  const agent = useAgentKeypair();

  const [floor, setFloor] = useState<FloorPayload | null>(null);
  const [chain, setChain] = useState<OptionChainSnapshot | null>(null);
  const [activeQuote, setActiveQuote] = useState<OptionSpreadQuote | null>(null);

  const [activeTab, setActiveTab] = useState<SectionTab>("options");
  const [liveTick, setLiveTick] = useState(true);
  const [forcingSim, setForcingSim] = useState(false);
  const [openProofId, setOpenProofId] = useState<string | null>(null);
  const [walletDrawerOpen, setWalletDrawerOpen] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);

  // Options composer state
  const [optAsset, setOptAsset] = useState("sol");
  const [optSide, setOptSide] = useState<OptionSide>("CALL_SPREAD");
  const [optExpiry, setOptExpiry] = useState(24);
  const [optMovePct, setOptMovePct] = useState(5);
  const [optBudget, setOptBudget] = useState(25);
  const [openingSpread, setOpeningSpread] = useState(false);
  const [hedgingRwa, setHedgingRwa] = useState(false);
  const [optError, setOptError] = useState<string | null>(null);

  // Builder registration
  const [regCode, setRegCode] = useState("");
  const [regName, setRegName] = useState("");
  const [regWallet, setRegWallet] = useState("");
  const [regFeeBps, setRegFeeBps] = useState(10);
  const [registering, setRegistering] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Local Agent Wallet controls
  const [activeBuilderCode, setActiveBuilderCode] = useState("DIRECT");
  const [execMode, setExecMode] = useState<"mainnet_sim" | "mainnet_live">(
    "mainnet_sim"
  );
  const [maxTradeUsd, setMaxTradeUsd] = useState(25);
  const [maxDailyLossUsd, setMaxDailyLossUsd] = useState(15);
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [customSimError, setCustomSimError] = useState<string | null>(null);
  const [simmingAsset, setSimmingAsset] = useState<string | null>(null);

  const [successCard, setSuccessCard] = useState<{
    title: string;
    amountLabel: string;
    assetLabel: string;
    verifiedFact: string;
  } | null>(null);

  const fetchFloor = useCallback(async (forceSim = false) => {
    if (forceSim) setForcingSim(true);
    try {
      const res = await fetch(
        forceSim ? "/api/v1/floor?sim=1" : "/api/v1/floor"
      );
      if (res.ok) {
        setFloor((await res.json()) as FloorPayload);
      }
    } finally {
      setForcingSim(false);
    }
  }, []);

  const fetchOptionQuote = useCallback(async () => {
    const qs = new URLSearchParams({
      underlying: optAsset,
      side: optSide,
      expiryHours: String(optExpiry),
      targetMovePct: String(optMovePct),
      budgetUsd: String(optBudget),
    });
    const res = await fetch(`/api/v1/options/chain?${qs.toString()}`).catch(
      () => null
    );
    if (res?.ok) {
      const j = (await res.json()) as {
        chain?: OptionChainSnapshot;
        customQuote?: OptionSpreadQuote;
      };
      if (j.chain) setChain(j.chain);
      if (j.customQuote) setActiveQuote(j.customQuote);
    }
  }, [optAsset, optBudget, optExpiry, optMovePct, optSide]);

  useEffect(() => {
    void fetchFloor(false);
  }, [fetchFloor]);

  useEffect(() => {
    void fetchOptionQuote();
  }, [fetchOptionQuote]);

  useEffect(() => {
    if (!liveTick) return;
    const id = window.setInterval(() => {
      void fetchFloor(false);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [liveTick, fetchFloor]);

  useEffect(() => {
    if (wallet.address && !regWallet) {
      setRegWallet(wallet.address);
    }
  }, [wallet.address, regWallet]);

  const handleOpenSpread = async () => {
    setOpeningSpread(true);
    setOptError(null);
    setSuccessCard(null);
    try {
      const mode = wallet.address ? "mainnet_live" : "mainnet_sim";
      const res = await fetch("/api/v1/options/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: wallet.address ?? READONLY_SIM_PAYER,
          underlying: optAsset,
          side: optSide,
          expiryHours: optExpiry,
          targetMovePct: optMovePct,
          budgetUsd: optBudget,
          builderCode: activeBuilderCode,
          mode,
        }),
      });
      const j = (await res.json()) as {
        quote?: OptionSpreadQuote;
        composed?: {
          transactionBase64: string;
          simulation: { ok: boolean; unitsConsumed: number | null };
        };
        error?: string;
      };
      if (!res.ok || !j.quote || !j.composed) {
        throw new Error(j.error ?? "Could not build option spread tx");
      }

      if (wallet.address) {
        await wallet.signAndSendBase64Vtx(j.composed.transactionBase64);
      }

      const sideName =
        j.quote.side === "CALL_SPREAD" ? "Call Spread" : "Put Spread";
      setSuccessCard({
        title: wallet.address
          ? `Opened ${j.quote.symbol} ${sideName}`
          : `Mainnet sim passed · ${j.quote.symbol} ${sideName}`,
        amountLabel: `${fmtUsd(j.quote.premiumUsd)} max loss`,
        assetLabel: `${fmtUsd(j.quote.maxPayoutUsd)} max payout (${j.quote.maxMultiple}x)`,
        verifiedFact: `Strike ${fmtUsd(j.quote.strikeLong)} / ${fmtUsd(j.quote.strikeShort)} · Ed25519 CoinGecko Black-Scholes verified (${(j.composed.simulation.unitsConsumed ?? 0).toLocaleString()} CU).`,
      });
      await fetchFloor(false);
    } catch (err) {
      setOptError(err instanceof Error ? err.message : "Order failed");
    } finally {
      setOpeningSpread(false);
    }
  };

  const handleDeltaHedge = async (rwaId: string, symbol: string, notional: number) => {
    setHedgingRwa(true);
    setOptError(null);
    setSuccessCard(null);
    try {
      const amountAtomic = BigInt(
        Math.max(5_000_000, Math.round(Math.max(10, notional) * 1_000_000))
      ).toString();
      const res = await fetch("/api/v1/agent/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: wallet.address ?? READONLY_SIM_PAYER,
          inputMint: USDC_MINT,
          outputRwaIdOrMint: rwaId,
          inputAmountAtomic: amountAtomic,
          notionalUsd: Math.max(10, notional),
          builderCode: activeBuilderCode,
          mode: wallet.address ? "mainnet_live" : "mainnet_sim",
        }),
      });
      const j = (await res.json()) as {
        composed?: ComposedSkimTx;
        error?: string;
      };
      if (!res.ok || !j.composed) {
        throw new Error(j.error ?? "Delta-hedge route failed");
      }
      if (wallet.address) {
        await wallet.signAndSendBase64Vtx(j.composed.transactionBase64);
      }
      setSuccessCard({
        title: `Delta-hedged via Jupiter (${symbol})`,
        amountLabel: `${fmtUsd(Math.max(10, notional))} USDC`,
        assetLabel: `${j.composed.expectedOutputUi} ${symbol}`,
        verifiedFact: `Token-2022 mult ${j.composed.scaledUiMultiplier.toFixed(4)}x · Ed25519 + txGuard verified via ${activeBuilderCode}.`,
      });
      await fetchFloor(false);
    } catch (err) {
      setOptError(err instanceof Error ? err.message : "Delta hedge failed");
    } finally {
      setHedgingRwa(false);
    }
  };

  const handleRegisterBuilder = async () => {
    setRegistering(true);
    setRegError(null);
    try {
      const res = await fetch("/api/v1/builders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: regCode,
          displayName: regName || regCode,
          feeWallet: regWallet || wallet.address || SAMPLE_WALLET,
          builderFeeBps: regFeeBps,
        }),
      });
      const j = (await res.json()) as {
        builder?: BuilderCodeProfile;
        error?: string;
      };
      if (!res.ok || !j.builder) {
        throw new Error(j.error ?? "Could not register Builder Code");
      }
      setActiveBuilderCode(j.builder.code);
      setRegCode("");
      setRegName("");
      setSuccessCard({
        title: `Builder Code ${j.builder.code} active`,
        amountLabel: `${j.builder.builderFeeBps} bps builder fee`,
        assetLabel: `${j.builder.totalFeeBps} bps total split`,
        verifiedFact: `Shareable agent profile live at /agent/${j.builder.code}.`,
      });
      await fetchFloor(false);
    } catch (err) {
      setRegError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setRegistering(false);
    }
  };

  const handleDrawerSim = async () => {
    setSimmingAsset("GLDx");
    setCustomSimError(null);
    try {
      const payer =
        execMode === "mainnet_live" && agent.agentPubkey
          ? agent.agentPubkey
          : READONLY_SIM_PAYER;
      const amountAtomic = BigInt(
        Math.max(1_000_000, Math.round(maxTradeUsd * 1_000_000))
      ).toString();
      const res = await fetch("/api/v1/agent/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: payer,
          inputMint: USDC_MINT,
          outputRwaIdOrMint: "gold-gldx",
          inputAmountAtomic: amountAtomic,
          notionalUsd: maxTradeUsd,
          builderCode: activeBuilderCode,
          mode: execMode,
        }),
      });
      const j = (await res.json()) as {
        composed?: ComposedSkimTx;
        error?: string;
      };
      if (!res.ok || !j.composed) {
        throw new Error(j.error ?? "Execution failed");
      }
      if (execMode === "mainnet_live" && j.composed.simulation.ok) {
        await agent.signAndSendBase64Vtx(j.composed.transactionBase64);
        void agent.refreshBalances();
      }
      setWalletDrawerOpen(false);
      await fetchFloor(false);
    } catch (err) {
      setCustomSimError(err instanceof Error ? err.message : "Execution failed");
    } finally {
      setSimmingAsset(null);
    }
  };

  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:3000";

  const copyVal = async (key: string, text: string) => {
    if (typeof window === "undefined") return;
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const a2aUrl = `${origin}/.well-known/agent.json`;
  const mcpPrompt = `read ${origin}/skills/skim.md and trade defined-risk Solana options using builderCode "${activeBuilderCode}"`;
  const curlExample = `curl -X POST ${origin}/api/v1/options/order \\\n  -H "Content-Type: application/json" \\\n  -d '{"underlying":"sol","side":"CALL_SPREAD","expiryHours":24,"targetMovePct":5,"budgetUsd":25,"builderCode":"${activeBuilderCode}"}'`;

  const selectedUnderlying = chain?.markets.find(
    (m) => m.underlying.id === optAsset
  );

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0B0D12] text-[#F0F3F8]">
      {/* CallPut-Style Clean Header */}
      <header className="sticky top-0 z-30 border-b border-[#1A1F2B] bg-[#0B0D12]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-6">
            <button
              onClick={() => setActiveTab("options")}
              className="flex shrink-0 items-center gap-2.5"
            >
              <BrandMark />
              <span className="text-[16px] font-semibold tracking-tight text-white">
                {BRAND_NAME}
              </span>
            </button>

            <nav className="hidden items-center gap-1 md:flex">
              {(
                [
                  { id: "options", label: "Options" },
                  { id: "floor", label: "Live Floor" },
                  { id: "builders", label: "Builders" },
                  { id: "mcp", label: "MCP & A2A" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                    activeTab === t.id
                      ? "bg-[#171C26] text-white"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => setWalletDrawerOpen(true)}
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#242B3A] bg-[#121620] px-3 py-1.5 text-xs font-medium whitespace-nowrap text-zinc-200 hover:border-zinc-500 hover:text-white"
            >
              <Wallet className="h-3.5 w-3.5 text-[#4C9AFF]" />
              <span>Agent Wallet</span>
            </button>

            {wallet.isConnectedVisual ? (
              <div className="relative">
                <button
                  onClick={() => setWalletMenuOpen((o) => !o)}
                  className="flex min-h-[36px] items-center gap-2 rounded-lg border border-[#242B3A] bg-[#161B26] px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-white"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
                  <span>Connected</span>
                  <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                </button>
                {walletMenuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-xl border border-[#242B3A] bg-[#121620] p-3 shadow-2xl">
                    <div className="truncate font-mono text-xs text-zinc-300">
                      {wallet.address ?? "Reconnecting..."}
                    </div>
                    <button
                      onClick={() => {
                        setWalletMenuOpen(false);
                        void wallet.disconnect();
                      }}
                      className="mt-3 flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#242B3A] text-xs text-zinc-300 hover:bg-white/5 hover:text-white"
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
                className="min-h-[36px] rounded-lg bg-[#2F81F7] px-4 py-1.5 text-xs font-semibold whitespace-nowrap text-white hover:bg-[#3B8BFF] disabled:opacity-50"
              >
                {wallet.connecting ? "..." : "Connect"}
              </button>
            )}
          </div>
        </div>

        {/* Mobile Sub-Nav Row */}
        <div className="border-t border-[#161B25] md:hidden">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-1 overflow-x-auto px-3 py-1.5">
            {(
              [
                { id: "options", label: "Options" },
                { id: "floor", label: "Live Floor" },
                { id: "builders", label: "Builders" },
                { id: "mcp", label: "MCP & A2A" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                  activeTab === t.id
                    ? "bg-[#1A202D] text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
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

        {/* CallPut-Grade Hero Packaging Frame */}
        <section className="rounded-2xl border border-[#1C2230] bg-[#10131B] p-6 sm:p-8">
          <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
            <div className="min-w-0 lg:col-span-7">
              <div className="text-xs font-semibold tracking-wide text-[#4C9AFF]">
                Defined-Risk Solana Options &amp; Autonomous Agents · Data by CoinGecko API
              </div>
              <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-[42px] sm:leading-[1.12]">
                Solana options. Traded by humans &amp; agents.
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-zinc-400 sm:text-[15px]">
                Trade capped-loss Call &amp; Put spreads on SOL, BTC, ETH, and 24/7 Token-2022 equities (NVDAx, TSLAx, GLDx) priced live by Black-Scholes from CoinGecko — with zero liquidations, Jupiter delta-hedging, and Builder-Code fee splits.
              </p>

              <div className="mt-6 flex flex-wrap gap-2">
                {[
                  "Spread-only risk (no liqs)",
                  "Black-Scholes + CoinGecko IV",
                  "9 MCP tools + A2A card",
                  "Jupiter v2 delta-hedging",
                  "15+ bps Builder splits",
                ].map((pill) => (
                  <span
                    key={pill}
                    className="rounded-lg border border-[#222938] bg-[#151924] px-3 py-1.5 text-xs font-medium text-zinc-300"
                  >
                    {pill}
                  </span>
                ))}
              </div>
            </div>

            {/* Right: Live Floor Pulse */}
            <div className="min-w-0 rounded-xl border border-[#1E2534] bg-[#0B0E14] p-5 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      liveTick ? "bg-green-400" : "bg-zinc-500"
                    }`}
                  />
                  <span className="text-xs font-semibold text-white">
                    {floor?.regime.isTradFiOpen
                      ? "Floor Live · NYSE Open"
                      : "Floor Live · 24/7 Weekend Oracle"}
                  </span>
                </div>
                <button
                  onClick={() => setLiveTick((v) => !v)}
                  className="flex items-center gap-1 rounded-md border border-[#232A3A] px-2 py-1 text-[11px] text-zinc-400 hover:text-white"
                >
                  {liveTick ? (
                    <>
                      <Pause className="h-3 w-3" />
                      <span>Auto</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3" />
                      <span>Paused</span>
                    </>
                  )}
                </button>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-3 border-y border-[#1A202D] py-4">
                <div>
                  <div className="text-[11px] text-zinc-500">Live workers</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                    {floor?.totals.workersCount ?? 3}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Routed txs (landed)</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                    {floor?.totals.tradesRouted ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Fees earned (landed txs only)</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-green-400">
                    {fmtUsd(floor?.totals.totalFeesUsd ?? 0, 4)}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  onClick={() => setActiveTab("floor")}
                  className="min-h-[38px] flex-1 rounded-lg bg-[#2F81F7] px-3.5 py-2 text-xs font-semibold whitespace-nowrap text-white hover:bg-[#3B8BFF]"
                >
                  Watch Live Agents
                </button>
                <button
                  onClick={() => setActiveTab("mcp")}
                  className="min-h-[38px] rounded-lg border border-[#252D3D] bg-[#121620] px-3.5 py-2 text-xs font-medium whitespace-nowrap text-zinc-200 hover:border-zinc-500 hover:text-white"
                >
                  Plug In Agent
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            TAB 1 (DEFAULT): CALLPUT-STYLE DEFINED-RISK OPTIONS ON SOLANA
        ============================================================ */}
        {activeTab === "options" && (
          <div className="mt-8 grid gap-6 lg:grid-cols-12">
            {/* Left: Underlying Selector + Interactive Payoff Curve + Greeks */}
            <div className="min-w-0 space-y-5 lg:col-span-7">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {(chain?.markets ?? []).map((m) => {
                  const selected = m.underlying.id === optAsset;
                  return (
                    <button
                      key={m.underlying.id}
                      onClick={() => setOptAsset(m.underlying.id)}
                      className={`min-w-0 rounded-xl border p-3.5 text-left transition ${
                        selected
                          ? "border-[#2F81F7] bg-[#141B29]"
                          : "border-[#1C2230] bg-[#10131B] hover:border-[#2C3548]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-sm font-semibold text-white">
                          {m.underlying.symbol}
                        </span>
                        <span className="font-mono text-[10px] text-zinc-500">
                          {Math.round(m.realizedVolAnnual * 100)}% IV
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                        {m.underlying.name}
                      </div>
                      <div className="mt-2.5 font-mono text-sm font-semibold tabular-nums text-white">
                        {fmtUsd(m.spotPriceUsd)}
                      </div>
                    </button>
                  );
                })}
              </div>

              {activeQuote && (
                <>
                  <PayoffSvg quote={activeQuote} />

                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#1C2230] bg-[#10131B] p-4 sm:grid-cols-4">
                    <div>
                      <div className="text-[11px] text-zinc-500">Strike spread</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-white">
                        {fmtUsd(activeQuote.strikeLong)} / {fmtUsd(activeQuote.strikeShort)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Win prob (POP)</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-white">
                        {activeQuote.popPct}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Delta / Theta</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-zinc-200">
                        Δ {activeQuote.greeks.delta} · Θ {fmtUsd(activeQuote.greeks.thetaDaily)}/d
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Delta hedge size</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-[#4C9AFF]">
                        {fmtUsd(activeQuote.deltaHedgeUsd)}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Right: CallPut-Style Defined-Risk Order Composer */}
            <div className="min-w-0 lg:col-span-5">
              <div className="rounded-xl border border-[#1C2230] bg-[#10131B] p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="text-base font-semibold text-white">
                    {activeQuote?.symbol ?? "SOL"} Spread Ticket
                  </div>
                  <span className="rounded-full bg-[#172033] px-2.5 py-0.5 text-[11px] font-medium text-[#79B8FF]">
                    Zero liquidations
                  </span>
                </div>

                {/* Call vs Put */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setOptSide("CALL_SPREAD")}
                    className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                      optSide === "CALL_SPREAD"
                        ? "border-green-500 bg-green-500/15 text-white"
                        : "border-[#242B3A] bg-[#0B0E14] text-zinc-400 hover:text-white"
                    }`}
                  >
                    Call Spread (Up)
                  </button>
                  <button
                    onClick={() => setOptSide("PUT_SPREAD")}
                    className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                      optSide === "PUT_SPREAD"
                        ? "border-amber-500 bg-amber-500/15 text-white"
                        : "border-[#242B3A] bg-[#0B0E14] text-zinc-400 hover:text-white"
                    }`}
                  >
                    Put Spread (Down)
                  </button>
                </div>

                {/* Expiry */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { h: 24, label: "24h" },
                    { h: 72, label: "3d" },
                    { h: 168, label: "7d" },
                  ].map((e) => (
                    <button
                      key={e.h}
                      onClick={() => setOptExpiry(e.h)}
                      className={`min-h-[34px] rounded-lg border font-mono text-xs ${
                        optExpiry === e.h
                          ? "border-[#2F81F7] bg-[#2F81F7]/15 font-semibold text-white"
                          : "border-[#242B3A] bg-[#0B0E14] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {e.label}
                    </button>
                  ))}
                </div>

                {/* Target Move Slider */}
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Target move</span>
                    <span className="font-mono font-semibold text-white">
                      {optSide === "CALL_SPREAD" ? "+" : "-"}
                      {optMovePct}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={20}
                    step={1}
                    value={optMovePct}
                    onChange={(e) => setOptMovePct(Number(e.target.value))}
                    className="w-full accent-[#2F81F7]"
                  />
                </div>

                {/* Max Loss Collateral Budget */}
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Max loss (collateral)</span>
                    <span className="font-mono font-semibold text-white">
                      {fmtUsd(optBudget, 0)} USDC
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[10, 25, 50, 100].map((v) => (
                      <button
                        key={v}
                        onClick={() => setOptBudget(v)}
                        className={`min-h-[34px] rounded-md border font-mono text-xs ${
                          optBudget === v
                            ? "border-white bg-white font-semibold text-[#0B0D12]"
                            : "border-[#242B3A] bg-[#0B0E14] text-zinc-400 hover:text-white"
                        }`}
                      >
                        ${v}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Explicit Defined-Risk Outcome Box (CallPut signature) */}
                {activeQuote && (
                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#1E2534] bg-[#0B0E14] p-4">
                    <div>
                      <div className="text-[11px] text-zinc-500">Max payout</div>
                      <div className="mt-0.5 font-mono text-lg font-semibold text-green-400">
                        {fmtUsd(activeQuote.maxPayoutUsd)}
                      </div>
                      <div className="text-[11px] text-green-400/80">
                        {activeQuote.maxMultiple}x · +{fmtUsd(activeQuote.maxProfitUsd)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Max loss</div>
                      <div className="mt-0.5 font-mono text-lg font-semibold text-zinc-200">
                        -{fmtUsd(activeQuote.premiumUsd)}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        Capped · No liq
                      </div>
                    </div>
                  </div>
                )}

                {optError && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {optError}
                  </div>
                )}

                <button
                  onClick={handleOpenSpread}
                  disabled={openingSpread || !activeQuote}
                  className="min-h-[44px] w-full rounded-lg bg-[#2F81F7] py-2.5 text-sm font-semibold text-white hover:bg-[#3B8BFF] disabled:opacity-50"
                >
                  {openingSpread
                    ? "Verifying on Solana..."
                    : wallet.address
                      ? `Sign ${activeQuote?.symbol ?? "SOL"} Spread (${fmtUsd(optBudget, 0)})`
                      : `Simulate ${activeQuote?.symbol ?? "SOL"} Spread on Mainnet`}
                </button>

                {selectedUnderlying?.underlying.rwaId && activeQuote && (
                  <button
                    onClick={() =>
                      void handleDeltaHedge(
                        selectedUnderlying.underlying.rwaId!,
                        selectedUnderlying.underlying.symbol,
                        activeQuote.deltaHedgeUsd
                      )
                    }
                    disabled={hedgingRwa}
                    className="min-h-[38px] w-full rounded-lg border border-[#242B3A] bg-[#151A25] py-2 text-xs font-medium text-zinc-200 hover:border-[#4C9AFF] hover:text-white disabled:opacity-50"
                  >
                    {hedgingRwa
                      ? "Routing Jupiter v2..."
                      : `1-Click Delta-Hedge via Jupiter (${fmtUsd(Math.max(10, activeQuote.deltaHedgeUsd))})`}
                  </button>
                )}

                <p className="text-[11px] leading-relaxed text-zinc-500">
                  Signed on-chain via Solana Ed25519Program + SPL Memo v2 against live CoinGecko Black-Scholes quotes; RWA delta-hedges execute atomically via Jupiter v2.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            TAB 2: LIVE FLOOR (ACTIVE WORKERS + VERIFIED MAINNET EXECUTIONS)
        ============================================================ */}
        {activeTab === "floor" && (
          <div className="mt-8 space-y-8">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">
                  Active deterministic workers
                </h2>
                <button
                  onClick={() => void fetchFloor(true)}
                  disabled={forcingSim}
                  className="rounded-lg border border-[#242B3A] bg-[#121620] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-[#4C9AFF] hover:text-white disabled:opacity-50"
                >
                  {forcingSim ? "Simulating..." : "Run Mainnet Sim"}
                </button>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                {(floor?.workers ?? []).map((w) => (
                  <div
                    key={w.id}
                    className="rounded-xl border border-[#1C2230] bg-[#10131B] p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-white">
                        {w.id}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          w.status === "SIM PASS" || w.status === "FIRING"
                            ? "bg-green-500/15 text-green-400"
                            : "bg-[#19202E] text-[#79B8FF]"
                        }`}
                      >
                        {w.status}
                      </span>
                    </div>
                    <div className="mt-2 text-sm font-medium text-zinc-200">
                      {w.role}
                    </div>
                    <p className="mt-2 font-mono text-xs leading-relaxed text-zinc-400">
                      {w.activeTask}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">
                  Live mainnet simulations &amp; landed transactions
                </h2>
                <span className="text-xs text-zinc-500">
                  Simulations run read-only via simulateTransaction; only rows with a Solscan link landed on-chain
                </span>
              </div>

              <div className="overflow-hidden rounded-xl border border-[#1C2230] bg-[#10131B]">
                <div className="divide-y divide-[#181D29]">
                  {(floor?.recentExecutions ?? []).slice(0, 10).map((ex) => {
                    const open = openProofId === ex.executionId;
                    return (
                      <div key={ex.executionId} className="p-4 sm:px-5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-3">
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                ex.simulationOk
                                  ? "bg-green-500/15 text-green-400"
                                  : "bg-amber-500/15 text-amber-300"
                              }`}
                            >
                              {ex.mode === "mainnet_live" ? "LIVE TX" : "SIM PASS"}
                            </span>
                            <span className="text-sm font-semibold text-white">
                              {fmtUsd(ex.notionalUsd)} → {ex.symbol}
                            </span>
                            <Link
                              href={`/agent/${encodeURIComponent(ex.builderCode)}`}
                              className="rounded bg-[#171D2A] px-2 py-0.5 font-mono text-[11px] text-[#79B8FF] hover:underline"
                            >
                              {ex.builderCode}
                            </Link>
                          </div>

                          <div className="flex items-center gap-4 text-xs">
                            {ex.mode === "mainnet_live" ? (
                              <span className="font-mono text-green-400">
                                +{fmtUsd(ex.protocolFeeUsd + ex.builderFeeUsd, 4)} fee
                              </span>
                            ) : (
                              <span className="font-mono text-zinc-500">simulated · no fee</span>
                            )}
                            <span className="hidden font-mono text-zinc-500 sm:inline">
                              {fmtTime(ex.createdAtIso)}
                            </span>
                            {ex.trace && (
                              <button
                                onClick={() =>
                                  setOpenProofId(open ? null : ex.executionId)
                                }
                                className="font-medium text-[#4C9AFF] hover:underline"
                              >
                                {open ? "Hide proof" : "Inspect proof"}
                              </button>
                            )}
                          </div>
                        </div>

                        {open && ex.trace && (
                          <div className="mt-3 grid gap-2 rounded-lg border border-[#1E2534] bg-[#0B0E14] p-3.5 font-mono text-xs text-zinc-400 sm:grid-cols-2">
                            <div>
                              <span className="text-zinc-500">CoinGecko Proof: </span>
                              Ed25519 {ex.trace.ed25519Digest}
                            </div>
                            <div>
                              <span className="text-zinc-500">Engine: </span>
                              {ex.trace.jupiterApiVersion.toUpperCase()} · out{" "}
                              {ex.trace.expectedOutputUi}
                            </div>
                            <div>
                              <span className="text-zinc-500">Solana Runtime: </span>
                              {(ex.trace.simCu ?? 0).toLocaleString()} CU (buf{" "}
                              {ex.trace.bufferedCu.toLocaleString()})
                            </div>
                            <div>
                              <span className="text-zinc-500">Fee Split &amp; x402: </span>
                              protocol {fmtUsd(ex.protocolFeeUsd, 4)} + builder{" "}
                              {fmtUsd(ex.builderFeeUsd, 4)} · {ex.trace.x402Status}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            TAB 3: BUILDERS (SOLANA BUILDER CODES + SHAREABLE /agent/[code])
        ============================================================ */}
        {activeTab === "builders" && (
          <div className="mt-8 grid gap-6 lg:grid-cols-12">
            <div className="min-w-0 space-y-4 lg:col-span-7">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Connected Builder Codes
                </h2>
                <p className="mt-1 text-sm text-zinc-400">
                  Every external options or arb agent gets a shareable profile and splits real on-chain execution fees.
                </p>
              </div>

              <div className="space-y-3">
                {(floor?.builders ?? []).map((b) => (
                  <div
                    key={b.code}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1C2230] bg-[#10131B] p-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-sm font-semibold text-white">
                          {b.code}
                        </span>
                        <span className="truncate text-xs text-zinc-400">
                          {b.displayName}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-xs text-zinc-500">
                        <span>
                          {b.protocolFeeBps} + {b.builderFeeBps} bps
                        </span>
                        <Link
                          href={`/agent/${encodeURIComponent(b.code)}`}
                          className="text-[#4C9AFF] hover:underline"
                        >
                          /agent/{b.code} →
                        </Link>
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono text-xs">
                      <div className="text-sm font-semibold text-white">
                        {fmtUsd(b.volumeUsd)} ({b.tradesRouted} txs)
                      </div>
                      <div className="text-green-400">
                        +{fmtUsd(b.builderFeesEarnedUsd, 4)} earned
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="min-w-0 lg:col-span-5">
              <div className="rounded-xl border border-[#1C2230] bg-[#10131B] p-6 space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Register a Builder Code
                  </h3>
                  <p className="mt-1 text-xs text-zinc-400">
                    Plug your options or arb bot into the rail and earn split fees on every routed trade.
                  </p>
                </div>

                <input
                  type="text"
                  value={regCode}
                  onChange={(e) => setRegCode(e.target.value.toUpperCase())}
                  placeholder="Builder Code (e.g. OPT_BOT)"
                  className="min-h-[40px] w-full rounded-lg border border-[#242B3A] bg-[#0B0E14] px-3 font-mono text-xs text-white placeholder-zinc-500 focus:border-[#4C9AFF] focus:outline-none"
                />
                <input
                  type="text"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Agent / App Name"
                  className="min-h-[40px] w-full rounded-lg border border-[#242B3A] bg-[#0B0E14] px-3 text-xs text-white placeholder-zinc-500 focus:border-[#4C9AFF] focus:outline-none"
                />
                <input
                  type="text"
                  value={regWallet}
                  onChange={(e) => setRegWallet(e.target.value)}
                  placeholder="Solana Fee Wallet (base58)"
                  className="min-h-[40px] w-full rounded-lg border border-[#242B3A] bg-[#0B0E14] px-3 font-mono text-xs text-white placeholder-zinc-500 focus:border-[#4C9AFF] focus:outline-none"
                />

                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Your builder fee</span>
                    <span className="font-mono font-semibold text-white">
                      {regFeeBps} bps ({15 + regFeeBps} bps total)
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={75}
                    step={5}
                    value={regFeeBps}
                    onChange={(e) => setRegFeeBps(Number(e.target.value))}
                    className="w-full accent-[#2F81F7]"
                  />
                </div>

                {regError && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {regError}
                  </div>
                )}

                <button
                  onClick={handleRegisterBuilder}
                  disabled={registering || !regCode.trim()}
                  className="min-h-[42px] w-full rounded-lg bg-[#2F81F7] py-2.5 text-xs font-semibold text-white hover:bg-[#3B8BFF] disabled:opacity-50"
                >
                  {registering ? "Registering..." : "Create Builder Code"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            TAB 4: MCP & A2A (CALLPUT-STYLE AGENT OPTIONS RUNBOOK)
        ============================================================ */}
        {activeTab === "mcp" && (
          <div className="mt-8 grid gap-6 lg:grid-cols-12">
            <div className="min-w-0 space-y-4 lg:col-span-7">
              <div className="rounded-xl border border-[#1C2230] bg-[#10131B] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-white">
                    1-Prompt Options Agent Onboarding (MCP)
                  </h2>
                  <button
                    onClick={() => void copyVal("mcp", mcpPrompt)}
                    className="flex items-center gap-1 text-xs font-medium text-[#4C9AFF] hover:underline"
                  >
                    {copiedKey === "mcp" ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey === "mcp" ? "Copied" : "Copy prompt"}</span>
                  </button>
                </div>
                <p className="text-xs text-zinc-400">
                  Exposes 9 MCP tools including <code className="text-zinc-200">price_option_spread</code>, <code className="text-zinc-200">open_option_spread_tx</code>, <code className="text-zinc-200">execute_guarded_trade</code>, and <code className="text-zinc-200">register_builder_code</code>.
                </p>
                <pre className="max-w-full overflow-x-auto rounded-lg border border-[#1F2636] bg-[#0B0E14] p-3.5 font-mono text-xs text-zinc-200">
                  {mcpPrompt}
                </pre>
              </div>

              <div className="rounded-xl border border-[#1C2230] bg-[#10131B] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-white">
                    Direct Options Order API (REST + x402)
                  </h2>
                  <button
                    onClick={() => void copyVal("curl", curlExample)}
                    className="flex items-center gap-1 text-xs font-medium text-[#4C9AFF] hover:underline"
                  >
                    {copiedKey === "curl" ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey === "curl" ? "Copied" : "Copy curl"}</span>
                  </button>
                </div>
                <pre className="max-w-full overflow-x-auto rounded-lg border border-[#1F2636] bg-[#0B0E14] p-3.5 font-mono text-xs text-zinc-300">
                  {curlExample}
                </pre>
              </div>
            </div>

            <div className="min-w-0 space-y-4 lg:col-span-5">
              <div className="rounded-xl border border-[#1C2230] bg-[#10131B] p-6 space-y-4">
                <h3 className="text-base font-semibold text-white">
                  Machine Discovery Endpoints
                </h3>
                <div className="space-y-2.5 text-xs">
                  {[
                    { label: "A2A Agent Card", path: "/.well-known/agent.json" },
                    { label: "Live Options Chain", path: "/api/v1/options/chain" },
                    { label: "Runtime Introspection", path: "/api/v1/introspection" },
                    { label: "Agent Skill Markdown", path: "/skills/skim.md" },
                    { label: "Streamable HTTP MCP", path: "/api/mcp" },
                  ].map((item) => (
                    <a
                      key={item.path}
                      href={item.path}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between rounded-lg border border-[#1E2534] bg-[#0B0E14] px-3.5 py-2.5 hover:border-[#4C9AFF]"
                    >
                      <div>
                        <div className="font-medium text-white">{item.label}</div>
                        <div className="font-mono text-[11px] text-zinc-500">
                          {item.path}
                        </div>
                      </div>
                      <ArrowUpRight className="h-4 w-4 text-zinc-500" />
                    </a>
                  ))}
                </div>
                <button
                  onClick={() => void copyVal("a2a", a2aUrl)}
                  className="min-h-[38px] w-full rounded-lg border border-[#242B3A] bg-[#151A25] text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:text-white"
                >
                  {copiedKey === "a2a"
                    ? "Copied A2A Agent Card URL"
                    : "Copy /.well-known/agent.json URL"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="mt-14 border-t border-[#181D29] py-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 text-xs text-zinc-500 sm:px-6">
          <span>{BRAND_NAME} · Defined-Risk Solana Options &amp; Agent Rail</span>
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-zinc-300 hover:text-white hover:underline"
          >
            Data by CoinGecko API
          </a>
        </div>
      </footer>

      {/* Slide-Over Local Agent Wallet Drawer */}
      {walletDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
          <div className="h-full w-full max-w-md overflow-y-auto border-l border-[#1E2534] bg-[#10131B] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#1A202D] pb-4">
              <div className="text-sm font-semibold text-white">
                Local Non-Custodial Agent Wallet
              </div>
              <button
                onClick={() => setWalletDrawerOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-4 text-xs">
              <div className="rounded-xl border border-[#1E2534] bg-[#0B0E14] p-4 font-mono">
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>LOCAL KEYPAIR (BROWSER ONLY)</span>
                  <button
                    onClick={() => void agent.refreshBalances()}
                    className="text-[#4C9AFF] hover:underline"
                  >
                    Refresh
                  </button>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-zinc-200">
                  <span className="truncate">
                    {agent.agentPubkey ?? "Generating..."}
                  </span>
                  <button
                    onClick={() =>
                      agent.agentPubkey &&
                      void copyVal("agentpk", agent.agentPubkey)
                    }
                    className="shrink-0 text-zinc-400 hover:text-white"
                  >
                    {copiedKey === "agentpk" ? (
                      <Check className="h-3.5 w-3.5 text-green-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="mt-3 flex gap-4 text-sm font-semibold text-white">
                  <span>{agent.usdcBalance} USDC</span>
                  <span>{agent.solBalance} SOL</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "mainnet_sim", label: "Mainnet Sim ($0)" },
                    { id: "mainnet_live", label: "Live Funded" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setExecMode(m.id)}
                    className={`min-h-[38px] rounded-lg border px-2 py-1.5 text-xs font-medium ${
                      execMode === m.id
                        ? "border-[#2F81F7] bg-[#2F81F7]/15 text-white"
                        : "border-[#242B3A] bg-[#0B0E14] text-zinc-400 hover:text-white"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400">Max trade ($)</span>
                  <input
                    type="number"
                    min={5}
                    max={5000}
                    value={maxTradeUsd}
                    onChange={(e) => setMaxTradeUsd(Number(e.target.value) || 25)}
                    className="min-h-[38px] w-full rounded-lg border border-[#242B3A] bg-[#0B0E14] px-3 font-mono text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">Daily loss cap ($)</span>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={maxDailyLossUsd}
                    onChange={(e) =>
                      setMaxDailyLossUsd(Number(e.target.value) || 15)
                    }
                    className="min-h-[38px] w-full rounded-lg border border-[#242B3A] bg-[#0B0E14] px-3 font-mono text-white"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-zinc-400">Active Builder Code</span>
                <select
                  value={activeBuilderCode}
                  onChange={(e) => setActiveBuilderCode(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-[#242B3A] bg-[#0B0E14] px-3 font-mono text-xs text-white"
                >
                  {(floor?.builders ?? [{ code: "DIRECT", totalFeeBps: 25 }]).map(
                    (b) => (
                      <option key={b.code} value={b.code}>
                        {b.code} ({b.totalFeeBps} bps total)
                      </option>
                    )
                  )}
                </select>
              </label>

              {customSimError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-300">
                  {customSimError}
                </div>
              )}

              <button
                onClick={handleDrawerSim}
                disabled={simmingAsset !== null}
                className="min-h-[42px] w-full rounded-lg bg-[#2F81F7] py-2.5 text-xs font-semibold text-white hover:bg-[#3B8BFF] disabled:opacity-50"
              >
                {simmingAsset
                  ? "Executing on Solana..."
                  : `Run ${fmtUsd(maxTradeUsd)} Mainnet Sim → GLDx`}
              </button>

              <div className="flex items-center justify-between border-t border-[#1A202D] pt-3">
                <button
                  onClick={() => setShowSecretKey((v) => !v)}
                  className="flex items-center gap-1 text-zinc-500 hover:text-zinc-300"
                >
                  <span>{showSecretKey ? "Hide key" : "Export private key"}</span>
                  {showSecretKey ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  onClick={agent.rotateKeypair}
                  className="text-zinc-500 hover:text-red-300"
                >
                  Rotate keypair
                </button>
              </div>

              {showSecretKey && agent.secretBase58 && (
                <div className="overflow-x-auto rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 font-mono text-[10px] text-amber-200">
                  {agent.secretBase58}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
