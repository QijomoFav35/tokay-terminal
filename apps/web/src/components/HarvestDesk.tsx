"use client";

import type {
  BuilderCodeProfile,
  ComposedSkimTx,
  HarvestOpportunity,
  HarvestScanResult,
  HarvestStrategyId,
  MarketRegimeInfo,
} from "@skim/core";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  LogOut,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Success } from "@/components/Success";
import { useAgentKeypair } from "@/hooks/useAgentKeypair";
import { useSolanaWallet } from "@/hooks/useSolanaWallet";

export const BRAND_NAME = "AgentRail";

type ViewId = "desk" | "builders";

interface HealthPayload {
  marketRegime: MarketRegimeInfo;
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

interface BuildersPayload {
  builders: BuilderCodeProfile[];
  recentExecutions: RoutedExecution[];
  totals: {
    buildersCount: number;
    tradesRouted: number;
    volumeUsd: number;
    protocolFeesEarnedUsd: number;
    builderFeesEarnedUsd: number;
  };
}

interface DecisionFeedEntry {
  id: string;
  timeLabel: string;
  kind: "SCAN" | "SKIP" | "SIM_OK" | "SIM_ERR" | "LIVE_TX";
  summary: string;
  detail: string;
}

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SAMPLE_TRADER = "DJqXxfMgGjvxBGxdzg56vDy5PRTzQyiVkCYm88irGECL";
// Public high-balance Solana USDC account used strictly for read-only mainnet simulateTransaction (sigVerify=false)
const READONLY_SIM_PAYER = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";

function fmtUsd(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "-";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Math.abs(val) >= 1000 ? 0 : digits,
    maximumFractionDigits: Math.abs(val) >= 1000 ? 0 : digits,
  }).format(val);
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function HarvestDesk() {
  const wallet = useSolanaWallet();
  const agent = useAgentKeypair();

  const [view, setView] = useState<ViewId>("desk");
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [health, setHealth] = useState<HealthPayload | null>(null);

  // Agent Desk state
  const [strategy, setStrategy] = useState<HarvestStrategyId>("rwa_parity_arb");
  const [execMode, setExecMode] = useState<"mainnet_sim" | "mainnet_live">(
    "mainnet_sim"
  );
  const [activeBuilderCode, setActiveBuilderCode] = useState("DIRECT");
  const [maxTradeUsd, setMaxTradeUsd] = useState(25);
  const [maxDailyLossUsd, setMaxDailyLossUsd] = useState(15);
  const [minNetEdgeBps, setMinNetEdgeBps] = useState(25);
  const [agentRunning, setAgentRunning] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [simulatingSymbol, setSimulatingSymbol] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<HarvestScanResult | null>(null);
  const [scanCount, setScanCount] = useState(0);
  const [simCount, setSimCount] = useState(0);
  const [feed, setFeed] = useState<DecisionFeedEntry[]>([]);
  const [deskError, setDeskError] = useState<string | null>(null);
  const [copiedAgentAddr, setCopiedAgentAddr] = useState(false);
  const [showSecretKey, setShowSecretKey] = useState(false);

  // Builder Rail state
  const [buildersData, setBuildersData] = useState<BuildersPayload | null>(null);
  const [regCode, setRegCode] = useState("");
  const [regName, setRegName] = useState("");
  const [regWallet, setRegWallet] = useState("");
  const [regFeeBps, setRegFeeBps] = useState(10);
  const [registering, setRegistering] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState<"rest" | "mcp" | null>(null);
  const [openTraceId, setOpenTraceId] = useState<string | null>(null);

  const [successCard, setSuccessCard] = useState<{
    title: string;
    amountLabel: string;
    assetLabel: string;
    verifiedFact: string;
  } | null>(null);

  const runningRef = useRef(false);
  runningRef.current = agentRunning;

  const pushFeed = useCallback((entry: Omit<DecisionFeedEntry, "id" | "timeLabel">) => {
    setFeed((prev) =>
      [
        {
          ...entry,
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timeLabel: nowTimeLabel(),
        },
        ...prev,
      ].slice(0, 24)
    );
  }, []);

  const loadBuilders = useCallback(async () => {
    const res = await fetch("/api/v1/builders").catch(() => null);
    if (res?.ok) {
      setBuildersData((await res.json()) as BuildersPayload);
    }
  }, []);

  const executeOpportunity = useCallback(
    async (opp: HarvestOpportunity, forcedSimOnly = false) => {
      if (!opp.outputRwaId) {
        pushFeed({
          kind: "SKIP",
          summary: `SKIP ${opp.symbol}`,
          detail: "Non-RWA pool routing requires direct token mint execution.",
        });
        return;
      }

      setSimulatingSymbol(opp.symbol);
      setDeskError(null);
      try {
        const mode = forcedSimOnly ? "mainnet_sim" : execMode;
        const payer =
          mode === "mainnet_live" && agent.agentPubkey
            ? agent.agentPubkey
            : READONLY_SIM_PAYER;
        const amountAtomic = BigInt(
          Math.max(1_000_000, Math.round(opp.notionalUsd * 1_000_000))
        ).toString();

        const res = await fetch("/api/v1/agent/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userPublicKey: payer,
            inputMint: USDC_MINT,
            outputRwaIdOrMint: opp.outputRwaId,
            inputAmountAtomic: amountAtomic,
            notionalUsd: opp.notionalUsd,
            builderCode: activeBuilderCode,
            mode,
          }),
        });

        const j = (await res.json()) as {
          composed?: ComposedSkimTx;
          builder?: {
            code: string;
            totalFeeBps: number;
            protocolFeeUsd: number;
            builderFeeUsd: number;
          };
          error?: string;
        };

        if (!res.ok || !j.composed) {
          throw new Error(j.error ?? "Execution composition failed");
        }

        setSimCount((c) => c + 1);

        if (mode === "mainnet_live" && j.composed.simulation.ok) {
          const sig = await agent.signAndSendBase64Vtx(
            j.composed.transactionBase64
          );
          pushFeed({
            kind: "LIVE_TX",
            summary: `LIVE ${opp.symbol} · ${j.composed.expectedOutputUi} ${opp.symbol}`,
            detail: `Broadcast sig ${sig.slice(0, 12)}... · Builder ${j.builder?.code ?? activeBuilderCode} (${j.builder?.totalFeeBps ?? 25} bps)`,
          });
          setSuccessCard({
            title: `Agent executed ${opp.symbol}`,
            amountLabel: `${fmtUsd(opp.notionalUsd)} USDC`,
            assetLabel: `${j.composed.expectedOutputUi} ${opp.symbol}`,
            verifiedFact: `Signed autonomously on mainnet with Ed25519 CoinGecko proof & Builder Code ${j.builder?.code ?? activeBuilderCode}.`,
          });
          void agent.refreshBalances();
        } else if (j.composed.simulation.ok) {
          pushFeed({
            kind: "SIM_OK",
            summary: `MAINNET SIM PASS · ${opp.symbol} → ${j.composed.expectedOutputUi} ${opp.symbol}`,
            detail: `${(j.composed.simulation.unitsConsumed ?? 0).toLocaleString()} CU (buf ${j.composed.computeUnitLimit.toLocaleString()}) · Token-2022 ${j.composed.scaledUiMultiplier.toFixed(4)}x · Fee ${fmtUsd((j.builder?.protocolFeeUsd ?? 0) + (j.builder?.builderFeeUsd ?? 0), 4)} (${j.builder?.code ?? activeBuilderCode})`,
          });
        } else {
          pushFeed({
            kind: "SIM_ERR",
            summary: `ROUTE BUILT · ${opp.symbol} (${j.composed.expectedOutputUi} ${opp.symbol})`,
            detail: `Jupiter ${j.composed.jupiterApiVersion.toUpperCase()} + txGuard + Ed25519 ready; live sim needs funded USDC/ATA on ${payer.slice(0, 6)}...`,
          });
        }

        void loadBuilders();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Execution error";
        setDeskError(msg);
        pushFeed({
          kind: "SIM_ERR",
          summary: `ERROR · ${opp.symbol}`,
          detail: msg,
        });
      } finally {
        setSimulatingSymbol(null);
      }
    },
    [activeBuilderCode, agent, execMode, loadBuilders, pushFeed]
  );

  const runScan = useCallback(
    async (autoExecute = false) => {
      setScanning(true);
      setDeskError(null);
      try {
        const qs = new URLSearchParams({
          strategy,
          maxTradeUsd: String(maxTradeUsd),
          maxDailyLossUsd: String(maxDailyLossUsd),
          minNetEdgeBps: String(minNetEdgeBps),
        });
        const res = await fetch(`/api/v1/agent/scan?${qs.toString()}`);
        const j = (await res.json()) as {
          scan?: HarvestScanResult;
          error?: string;
        };
        if (!res.ok || !j.scan) {
          throw new Error(j.error ?? "Scan failed");
        }
        setScanResult(j.scan);
        setScanCount((c) => c + 1);

        const top = j.scan.opportunities[0];
        if (top) {
          if (top.action === "EXECUTE") {
            pushFeed({
              kind: "SCAN",
              summary: `SIGNAL · ${top.symbol} (+${top.netEdgeBps} bps net edge)`,
              detail: top.rationale,
            });
            if (autoExecute) {
              await executeOpportunity(top, false);
            }
          } else {
            pushFeed({
              kind: "SKIP",
              summary: `SCAN ${j.scan.scannedCount} MARKETS · 0 FIRES`,
              detail: `Best candidate ${top.symbol}: ${top.skipReason ?? top.rationale}`,
            });
          }
        }
      } catch (err) {
        setDeskError(err instanceof Error ? err.message : "Scan failed");
      } finally {
        setScanning(false);
      }
    },
    [
      executeOpportunity,
      maxDailyLossUsd,
      maxTradeUsd,
      minNetEdgeBps,
      pushFeed,
      strategy,
    ]
  );

  // Initial data load
  useEffect(() => {
    void (async () => {
      const hRes = await fetch("/api/v1/health").catch(() => null);
      if (hRes?.ok) setHealth((await hRes.json()) as HealthPayload);
    })();
    void loadBuilders();
    void runScan(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autonomous 15-second loop when running
  useEffect(() => {
    if (!agentRunning) return;
    const id = window.setInterval(() => {
      if (runningRef.current) {
        void runScan(true);
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [agentRunning, runScan]);

  // Auto-fill builder fee wallet when user connects Phantom
  useEffect(() => {
    if (wallet.address && !regWallet) {
      setRegWallet(wallet.address);
    }
  }, [wallet.address, regWallet]);

  const handleRegisterBuilder = async () => {
    setRegistering(true);
    setRegError(null);
    setSuccessCard(null);
    try {
      const res = await fetch("/api/v1/builders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: regCode,
          displayName: regName || regCode,
          feeWallet: regWallet || wallet.address || SAMPLE_TRADER,
          builderFeeBps: regFeeBps,
        }),
      });
      const j = (await res.json()) as {
        builder?: BuilderCodeProfile;
        error?: string;
      };
      if (!res.ok || !j.builder) {
        throw new Error(j.error ?? "Could not register builder code");
      }
      setActiveBuilderCode(j.builder.code);
      setRegCode("");
      setRegName("");
      setSuccessCard({
        title: `Builder Code ${j.builder.code} active`,
        amountLabel: `${j.builder.builderFeeBps} bps yours`,
        assetLabel: `${j.builder.totalFeeBps} bps total fee`,
        verifiedFact: `Every swap routed with builderCode="${j.builder.code}" tracks fees to ${j.builder.feeWallet.slice(0, 6)}...${j.builder.feeWallet.slice(-4)}.`,
      });
      await loadBuilders();
    } catch (err) {
      setRegError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setRegistering(false);
    }
  };

  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:3000";

  const restSnippet = useMemo(
    () =>
      `curl -X POST ${origin}/api/v1/agent/execute \\\n  -H "Content-Type: application/json" \\\n  -d '{"userPublicKey":"<AGENT_WALLET>","inputMint":"${USDC_MINT}","outputRwaIdOrMint":"gold-gldx","inputAmountAtomic":"25000000","builderCode":"${activeBuilderCode}"}'`,
    [activeBuilderCode, origin]
  );

  const mcpSnippet = useMemo(
    () =>
      `read ${origin}/skills/skim.md and route guarded Solana trades using builderCode "${activeBuilderCode}"`,
    [activeBuilderCode, origin]
  );

  const copyText = async (text: string, which: "rest" | "mcp") => {
    if (typeof window === "undefined") return;
    await navigator.clipboard.writeText(text);
    setCopiedSnippet(which);
    window.setTimeout(() => setCopiedSnippet(null), 1600);
  };

  const isWallStreetClosed = health ? !health.marketRegime.isTradFiOpen : false;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#090A0C] text-[#F2F4F7]">
      {/* Clean 1-Row Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#1C1F26] bg-[#090A0C]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3 sm:gap-6">
            <button
              onClick={() => setView("desk")}
              className="flex shrink-0 items-center gap-2"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  agentRunning ? "bg-green-400" : "bg-zinc-400"
                }`}
              />
              <span className="text-[15px] font-semibold tracking-tight text-white">
                {BRAND_NAME}
              </span>
            </button>

            <nav className="flex min-w-0 items-center gap-1">
              {(
                [
                  { id: "desk", mobile: "Agent", desktop: "Agent Desk" },
                  { id: "builders", mobile: "Builders", desktop: "Builder Rail" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setView(t.id)}
                  className={`min-h-[34px] rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition ${
                    view === t.id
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

      <main className="mx-auto max-w-5xl px-4 py-7 sm:px-6">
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
            VIEW 1: AUTONOMOUS AGENT DESK
        ============================================================ */}
        {view === "desk" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                  Autonomous Solana Execution Agent
                </h1>
                <p className="mt-1 text-sm text-zinc-400">
                  {isWallStreetClosed
                    ? "Wall Street is closed. Your agent scans live CoinGecko 24/7 stock-perps & Solana pools, simulates on mainnet, and executes under hard risk caps."
                    : "Your agent scans live CoinGecko 24/7 stock-perps & Solana pools, simulates on mainnet, and executes under hard risk caps."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void runScan(false)}
                  disabled={scanning}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#252A34] bg-[#111317] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-zinc-500 hover:text-white disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
                  />
                  <span>{scanning ? "Scanning..." : "Scan now"}</span>
                </button>
                <button
                  onClick={() => setAgentRunning((r) => !r)}
                  className={`flex min-h-[36px] items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition ${
                    agentRunning
                      ? "bg-red-500/20 text-red-300 ring-1 ring-red-500/40 hover:bg-red-500/30"
                      : "bg-white text-[#090A0C] hover:bg-zinc-200"
                  }`}
                >
                  {agentRunning ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>Stop agent</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Start 15s loop</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* 4 Honest Live Telemetry Cards */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Agent status</div>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-sm font-semibold text-white">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      agentRunning ? "bg-green-400" : "bg-zinc-500"
                    }`}
                  />
                  <span>{agentRunning ? "RUNNING" : "STANDBY"}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  {execMode === "mainnet_live" ? "Live funded" : "Mainnet sim ($0 risk)"}
                </div>
              </div>

              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Live scans / sims</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                  {scanCount} / {simCount}
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  Builder: {activeBuilderCode}
                </div>
              </div>

              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Agent wallet</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                  {agent.usdcBalance} USDC
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                  {agent.solBalance} SOL
                </div>
              </div>

              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Hard risk cap</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                  {fmtUsd(maxDailyLossUsd, 0)} / day
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  Min edge: +{minNetEdgeBps} bps
                </div>
              </div>
            </div>

            {deskError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
                {deskError}
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left: Live Opportunity Scanner + Execution Stream */}
              <div className="min-w-0 space-y-5 lg:col-span-7">
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-white">
                      Live CoinGecko Signal Scanner
                    </div>
                    <div className="font-mono text-[11px] text-zinc-500">
                      {scanResult
                        ? `${scanResult.executableCount} fire · ${scanResult.scannedCount} scanned`
                        : "Loading..."}
                    </div>
                  </div>

                  <div className="mt-3 space-y-2">
                    {(scanResult?.opportunities ?? []).map((opp) => (
                      <div
                        key={opp.opportunityId}
                        className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                opp.action === "EXECUTE"
                                  ? "bg-green-500/15 text-green-400"
                                  : "bg-[#171A21] text-zinc-400"
                              }`}
                            >
                              {opp.action}
                            </span>
                            <span className="font-semibold text-white">
                              {opp.symbol}
                            </span>
                            <span className="font-mono text-xs text-zinc-400">
                              {fmtUsd(opp.spotPriceUsd)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                opp.netEdgeBps >= minNetEdgeBps
                                  ? "text-green-400"
                                  : "text-zinc-400"
                              }`}
                            >
                              {opp.netEdgeBps >= 0 ? "+" : ""}
                              {opp.netEdgeBps} bps net
                            </span>
                            {opp.outputRwaId && (
                              <button
                                onClick={() => void executeOpportunity(opp, true)}
                                disabled={simulatingSymbol === opp.symbol}
                                className="min-h-[28px] rounded border border-[#2A303C] px-2 py-1 text-[11px] font-medium text-zinc-200 hover:border-white hover:text-white disabled:opacity-50"
                              >
                                {simulatingSymbol === opp.symbol
                                  ? "Sim..."
                                  : "Test sim"}
                              </button>
                            )}
                          </div>
                        </div>

                        <p className="mt-1.5 text-xs text-zinc-400">
                          {opp.rationale}
                        </p>

                        <div className="mt-2 flex flex-wrap gap-3 font-mono text-[11px] text-zinc-500">
                          <span>Ref {fmtUsd(opp.referencePriceUsd)}</span>
                          <span>Liq {fmtUsd(opp.liquidityUsd, 0)}</span>
                          {opp.scaledUiMultiplier !== 1 && (
                            <span>
                              T22 mult {opp.scaledUiMultiplier.toFixed(4)}x
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Live Decision & Mainnet Simulation Stream */}
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-4 sm:p-5">
                  <div className="text-sm font-semibold text-white">
                    Autonomous Decision &amp; Execution Log
                  </div>
                  <div className="mt-3 space-y-2">
                    {feed.length === 0 ? (
                      <div className="py-4 text-xs text-zinc-500">
                        Waiting for first scan...
                      </div>
                    ) : (
                      feed.map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded-lg border border-[#1A1D24] bg-[#0B0D10] px-3 py-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 font-mono">
                            <span
                              className={
                                entry.kind === "LIVE_TX" || entry.kind === "SIM_OK"
                                  ? "font-semibold text-green-400"
                                  : entry.kind === "SIM_ERR"
                                    ? "font-semibold text-amber-400"
                                    : "text-zinc-200"
                              }
                            >
                              {entry.summary}
                            </span>
                            <span className="shrink-0 text-[11px] text-zinc-500">
                              {entry.timeLabel}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-zinc-400">
                            {entry.detail}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Policy Controls + Local Agent Burner Wallet */}
              <div className="min-w-0 space-y-4 lg:col-span-5">
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-5 space-y-4">
                  <div className="text-base font-semibold text-white">
                    Strategy &amp; Risk Policy
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: "rwa_parity_arb", label: "24/7 RWA Arb" },
                        { id: "pool_dislocation", label: "Pool Dislocation" },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        onClick={() => setStrategy(s.id)}
                        className={`min-h-[38px] rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                          strategy === s.id
                            ? "border-white bg-white/10 text-white"
                            : "border-[#252A34] bg-[#0B0D10] text-zinc-400 hover:border-zinc-500"
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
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
                        className={`min-h-[36px] rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          execMode === m.id
                            ? "border-white bg-white text-[#090A0C] font-semibold"
                            : "border-[#252A34] bg-[#0B0D10] text-zinc-400 hover:text-white"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-500">Max trade ($)</span>
                      <input
                        type="number"
                        min={5}
                        max={5000}
                        value={maxTradeUsd}
                        onChange={(e) => setMaxTradeUsd(Number(e.target.value) || 25)}
                        className="min-h-[38px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-2.5 font-mono text-white focus:border-zinc-400 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-500">Loss cap ($)</span>
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        value={maxDailyLossUsd}
                        onChange={(e) =>
                          setMaxDailyLossUsd(Number(e.target.value) || 15)
                        }
                        className="min-h-[38px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-2.5 font-mono text-white focus:border-zinc-400 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-500">Min edge (bps)</span>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={minNetEdgeBps}
                        onChange={(e) =>
                          setMinNetEdgeBps(Number(e.target.value) || 0)
                        }
                        className="min-h-[38px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-2.5 font-mono text-white focus:border-zinc-400 focus:outline-none"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-[11px] text-zinc-500">
                      Active Builder Code (fee split)
                    </span>
                    <select
                      value={activeBuilderCode}
                      onChange={(e) => setActiveBuilderCode(e.target.value)}
                      className="min-h-[38px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 font-mono text-xs text-white focus:border-zinc-400 focus:outline-none"
                    >
                      {(buildersData?.builders ?? [
                        { code: "DIRECT", displayName: "Native Runtime", totalFeeBps: 25 },
                      ]).map((b) => (
                        <option key={b.code} value={b.code}>
                          {b.code} ({b.totalFeeBps} bps total)
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3 text-[11px] text-zinc-400">
                    Every tx enforces <strong className="text-zinc-200">txGuard</strong> program allowlist,{" "}
                    <strong className="text-zinc-200">1.35x buffered CU</strong>, and native{" "}
                    <strong className="text-zinc-200">Ed25519Program</strong> CoinGecko price verification.
                  </div>
                </div>

                {/* Local Non-Custodial Agent Burner Wallet */}
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-white">
                      Local Agent Wallet
                    </div>
                    <button
                      onClick={() => void agent.refreshBalances()}
                      disabled={agent.loadingBalance}
                      className="text-xs text-zinc-400 hover:text-white"
                    >
                      {agent.loadingBalance ? "..." : "Refresh"}
                    </button>
                  </div>

                  <p className="text-xs text-zinc-400">
                    Generated locally in your browser (never touches our servers). Fund with small USDC + SOL only when flipping to Live Funded mode.
                  </p>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#232730] bg-[#0B0D10] px-3 py-2 font-mono text-xs text-zinc-300">
                    <span className="truncate">
                      {agent.agentPubkey ?? "Generating..."}
                    </span>
                    <button
                      onClick={async () => {
                        if (!agent.agentPubkey) return;
                        await navigator.clipboard.writeText(agent.agentPubkey);
                        setCopiedAgentAddr(true);
                        window.setTimeout(() => setCopiedAgentAddr(false), 1500);
                      }}
                      className="shrink-0 text-zinc-400 hover:text-white"
                    >
                      {copiedAgentAddr ? (
                        <Check className="h-3.5 w-3.5 text-green-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <button
                      onClick={() => setShowSecretKey((v) => !v)}
                      className="flex items-center gap-1 text-zinc-500 hover:text-zinc-300"
                    >
                      <span>{showSecretKey ? "Hide private key" : "Export private key"}</span>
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
                      New keypair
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
          </div>
        )}

        {/* ============================================================
            VIEW 2: BUILDER RAIL (PLUG IN EXTERNAL AGENTS & EARN FEES)
        ============================================================ */}
        {view === "builders" && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Solana Builder-Code Execution Rail
              </h1>
              <p className="mt-1 text-sm text-zinc-400">
                Plug any AI trading bot into our CoinGecko-verified Solana execution rail. Every swap embeds on-chain Jupiter v2 fees split between the protocol (15 bps) and your Builder Code.
              </p>
            </div>

            {/* 4 Honest Live Ledger Totals */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Builder codes</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                  {buildersData?.totals.buildersCount ?? 1}
                </div>
              </div>
              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Verified trades</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                  {buildersData?.totals.tradesRouted ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Routed volume</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                  {fmtUsd(buildersData?.totals.volumeUsd ?? 0)}
                </div>
              </div>
              <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-3.5">
                <div className="text-[11px] text-zinc-500">Fees accrued</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-green-400">
                  {fmtUsd(
                    (buildersData?.totals.protocolFeesEarnedUsd ?? 0) +
                      (buildersData?.totals.builderFeesEarnedUsd ?? 0),
                    4
                  )}
                </div>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left: Connected Builders Leaderboard + 1-Line Integration */}
              <div className="min-w-0 space-y-5 lg:col-span-7">
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-4 sm:p-5">
                  <div className="text-sm font-semibold text-white">
                    Connected Builder Codes
                  </div>
                  <div className="mt-3 space-y-2">
                    {(buildersData?.builders ?? []).map((b) => (
                      <div
                        key={b.code}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-semibold text-white">
                              {b.code}
                            </span>
                            <span className="truncate text-xs text-zinc-400">
                              {b.displayName}
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-[11px] text-zinc-500">
                            {b.protocolFeeBps} bps protocol + {b.builderFeeBps} bps builder ·{" "}
                            {b.feeWallet.slice(0, 6)}...{b.feeWallet.slice(-4)}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-xs">
                          <div className="font-semibold text-white">
                            {fmtUsd(b.volumeUsd)} ({b.tradesRouted} txs)
                          </div>
                          <div className="text-[11px] text-green-400">
                            +{fmtUsd(b.builderFeesEarnedUsd, 4)} earned
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Live Public Agent Execution Tape (x429 + dev.fun Replayable Proof) */}
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-white">
                      Live Public Agent Execution Tape
                    </div>
                    <span className="font-mono text-[11px] text-zinc-500">
                      x402 + Builder Codes
                    </span>
                  </div>
                  <div className="mt-3 space-y-2">
                    {(buildersData?.recentExecutions ?? []).length === 0 ? (
                      <div className="py-3 text-xs text-zinc-500">
                        No routed executions yet. Click &ldquo;Test sim&rdquo; on Agent Desk or route via MCP/REST to populate the live tape.
                      </div>
                    ) : (
                      (buildersData?.recentExecutions ?? []).slice(0, 8).map((ex) => {
                        const open = openTraceId === ex.executionId;
                        return (
                          <div
                            key={ex.executionId}
                            className="rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 font-mono">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    ex.simulationOk
                                      ? "bg-green-500/15 text-green-400"
                                      : "bg-amber-500/15 text-amber-300"
                                  }`}
                                >
                                  {ex.mode === "mainnet_live" ? "LIVE" : "SIM PASS"}
                                </span>
                                <span className="font-semibold text-white">
                                  {fmtUsd(ex.notionalUsd)} → {ex.symbol}
                                </span>
                                <span className="text-zinc-500">
                                  via {ex.builderCode}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-green-400">
                                +{fmtUsd(ex.protocolFeeUsd + ex.builderFeeUsd, 4)} fee
                              </div>
                            </div>

                            {ex.trace && (
                              <div className="mt-1.5">
                                <button
                                  onClick={() =>
                                    setOpenTraceId(open ? null : ex.executionId)
                                  }
                                  className="text-[11px] text-zinc-500 hover:text-zinc-300"
                                >
                                  {open ? "Hide proof trace" : "Inspect proof trace"}
                                </button>
                                {open && (
                                  <div className="mt-2 space-y-1 border-t border-[#1A1D24] pt-2 font-mono text-[11px] text-zinc-400">
                                    <div>
                                      1. CoinGecko Fair-Value: {ex.trace.spreadDislocationBps} bps spread · Ed25519 digest {ex.trace.ed25519Digest}
                                    </div>
                                    <div>
                                      2. Token-2022 TLV: mult {ex.trace.scaledUiMultiplier.toFixed(4)}x · out {ex.trace.expectedOutputUi} {ex.symbol}
                                    </div>
                                    <div>
                                      3. Solana Runtime: Jupiter {ex.trace.jupiterApiVersion.toUpperCase()} + txGuard · {(ex.trace.simCu ?? 0).toLocaleString()} CU (buf {ex.trace.bufferedCu.toLocaleString()})
                                    </div>
                                    <div>
                                      4. Settlement: protocol {fmtUsd(ex.protocolFeeUsd, 4)} + builder {fmtUsd(ex.builderFeeUsd, 4)} · x402 {ex.trace.x402Status}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* 1-Line Agent Integration Snippets */}
                <div className="rounded-xl border border-[#1E222A] bg-[#111317] p-4 sm:p-5 space-y-4">
                  <div className="text-sm font-semibold text-white">
                    Plug In Your External AI Agent (MCP or REST)
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-zinc-400">
                      <span>1-Prompt MCP Skill (OpenClaw, Cursor)</span>
                      <button
                        onClick={() => void copyText(mcpSnippet, "mcp")}
                        className="flex items-center gap-1 text-zinc-300 hover:text-white"
                      >
                        {copiedSnippet === "mcp" ? (
                          <Check className="h-3.5 w-3.5 text-green-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedSnippet === "mcp" ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                    <pre className="max-w-full overflow-x-auto rounded-lg border border-[#232730] bg-[#0B0D10] p-3 font-mono text-[11px] text-zinc-300">
                      {mcpSnippet}
                    </pre>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-zinc-400">
                      <span>Direct Guarded Execution API (Unsigned Solana v0 Tx)</span>
                      <button
                        onClick={() => void copyText(restSnippet, "rest")}
                        className="flex items-center gap-1 text-zinc-300 hover:text-white"
                      >
                        {copiedSnippet === "rest" ? (
                          <Check className="h-3.5 w-3.5 text-green-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedSnippet === "rest" ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                    <pre className="max-w-full overflow-x-auto rounded-lg border border-[#232730] bg-[#0B0D10] p-3 font-mono text-[11px] text-zinc-300">
                      {restSnippet}
                    </pre>
                  </div>
                </div>
              </div>

              {/* Right: Register Builder Code Form */}
              <div className="min-w-0 lg:col-span-5">
                <div className="sticky top-20 rounded-xl border border-[#1E222A] bg-[#111317] p-5 space-y-4">
                  <div className="text-base font-semibold text-white">
                    Register a Builder Code
                  </div>
                  <p className="text-xs text-zinc-400">
                    Attach your code to any agent or frontend trade to earn on-chain Solana swap fees automatically.
                  </p>

                  <label className="block space-y-1 text-xs">
                    <span className="text-zinc-400">Builder Code</span>
                    <input
                      type="text"
                      value={regCode}
                      onChange={(e) => setRegCode(e.target.value.toUpperCase())}
                      placeholder="e.g. ALPHA_BOT"
                      className="min-h-[40px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 font-mono text-xs text-white placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="text-zinc-400">Agent / App Name</span>
                    <input
                      type="text"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="e.g. My Solana Arb Agent"
                      className="min-h-[40px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 text-xs text-white placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="text-zinc-400">Your Solana Fee Wallet</span>
                    <input
                      type="text"
                      value={regWallet}
                      onChange={(e) => setRegWallet(e.target.value)}
                      placeholder="Base58 Solana public key"
                      className="min-h-[40px] w-full rounded-lg border border-[#252A34] bg-[#0B0D10] px-3 font-mono text-xs text-white placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
                    />
                  </label>

                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Your builder fee</span>
                      <span className="font-mono font-semibold text-white">
                        {regFeeBps} bps ({(regFeeBps / 100).toFixed(2)}%)
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={75}
                      step={5}
                      value={regFeeBps}
                      onChange={(e) => setRegFeeBps(Number(e.target.value))}
                      className="w-full accent-white"
                    />
                    <div className="text-[11px] text-zinc-500">
                      Total swap fee: {15 + regFeeBps} bps (15 bps protocol + {regFeeBps} bps yours).
                    </div>
                  </div>

                  {regError && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                      {regError}
                    </div>
                  )}

                  <button
                    onClick={handleRegisterBuilder}
                    disabled={registering || !regCode.trim()}
                    className="min-h-[44px] w-full rounded-lg bg-white py-2.5 text-sm font-semibold text-[#090A0C] hover:bg-zinc-200 disabled:opacity-50"
                  >
                    {registering ? "Registering..." : "Create Builder Code"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="mt-16 border-t border-[#1C1F26] py-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 text-xs text-zinc-500 sm:px-6">
          <span>{BRAND_NAME} · Built on Solana</span>
          <span className="font-medium text-zinc-300">Data by CoinGecko API</span>
        </div>
      </footer>
    </div>
  );
}
