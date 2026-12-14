import "react-native-get-random-values";
import { Buffer } from "buffer";
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;

import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  authorizeSeekerWallet,
  signAndSendAtomicSkimViaMwa,
  type MwaAuthSession,
} from "./src/mwa";

const API_BASE =
  (Constants.expoConfig?.extra?.apiBaseUrl as string | undefined) ??
  "http://10.0.2.2:3000";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

interface FairValueItem {
  asset: { id: string; symbol: string; name: string; mint: string; program: string };
  perpFairPriceUsd: number;
  impliedOpenGapPct: number;
  spreadDislocationBps: number;
  guardStatus: "SAFE" | "CAUTION" | "BLOCKED";
  guardReason: string;
  attestation: { scaledUiMultiplier: number; cgSourceDigest: string };
  regime: { regime: string; nyTimeIso: string };
}

interface ReceiptSummary {
  receiptId: string;
  summary: {
    totalRoundTripTaxUsd: number;
    totalPeakUnrealizedGainsUsd: number;
    roundTripRatioPct: number;
    analyzedTokens: number;
  };
  counterfactuals: Array<{
    rwaSymbol: string;
    currentValueUsd: number;
    estimatedUnitsOwned: number;
  }>;
  evidenceDigest: string;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export default function App() {
  const [session, setSession] = useState<MwaAuthSession | null>(null);
  const [tab, setTab] = useState<"receipt" | "skim" | "rail">("receipt");
  const [walletInput, setWalletInput] = useState("");
  const [quotes, setQuotes] = useState<FairValueItem[]>([]);
  const [selectedRwaId, setSelectedRwaId] = useState("gold-gldx");
  const [receipt, setReceipt] = useState<ReceiptSummary | null>(null);
  const [usdcAmount, setUsdcAmount] = useState("25");
  const [loading, setLoading] = useState(false);
  const [lastTxSig, setLastTxSig] = useState<string | null>(null);

  const loadFairValues = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/fair-value`);
      if (res.ok) {
        const json = (await res.json()) as { quotes?: FairValueItem[] };
        setQuotes(json.quotes ?? []);
      }
    } catch {
      // Offline / unreachable backend
    }
  }, []);

  useEffect(() => {
    void loadFairValues();
  }, [loadFairValues]);

  const handleConnectSeedVault = async () => {
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      const auth = await authorizeSeekerWallet();
      setSession(auth);
      setWalletInput(auth.publicKeyBase58);
      Alert.alert("Seed Vault Connected", `${auth.publicKeyBase58.slice(0, 6)}...${auth.publicKeyBase58.slice(-6)}`);
    } catch (err) {
      Alert.alert("MWA Connection Error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleAudit = async () => {
    const target = (walletInput || session?.publicKeyBase58 || "").trim();
    if (!target) {
      Alert.alert("Wallet Required", "Connect Seed Vault or paste a Solana wallet address.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/v1/receipt/${encodeURIComponent(target)}?skimBps=2500`);
      const json = (await res.json()) as { receipt?: ReceiptSummary; error?: string };
      if (!res.ok || !json.receipt) throw new Error(json.error ?? "Audit failed");
      setReceipt(json.receipt);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert("Audit Failed", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleOneTapSkim = async () => {
    if (!session) {
      Alert.alert("Connect Seed Vault", "Authorize Solana Mobile Wallet Adapter first.");
      return;
    }
    const amt = Number(usdcAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;

    setLoading(true);
    try {
      const atomic = String(Math.round(amt * 1_000_000));
      const res = await fetch(`${API_BASE}/api/v1/skim/compose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: session.publicKeyBase58,
          inputMint: USDC_MINT,
          outputRwaIdOrMint: selectedRwaId,
          inputAmountAtomic: atomic,
          slippageBps: 100,
        }),
      });
      const json = (await res.json()) as {
        composed?: { transactionBase64: string; expectedOutputUi: number };
        error?: string;
      };
      if (!res.ok || !json.composed) throw new Error(json.error ?? "Compose failed");

      const sig = await signAndSendAtomicSkimViaMwa(
        json.composed.transactionBase64,
        session.authToken
      );
      setLastTxSig(sig);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Settled on Solana Mainnet", `Signature: ${sig.slice(0, 12)}...`);
    } catch (err) {
      Alert.alert("Settlement Error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const scheduleProfitAlertDemo = async () => {
    await Notifications.requestPermissionsAsync();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "SKIM Profit-Lock Alert · Seeker",
        body: "Long-tail bag crossed +50% unrealized gain. Tap to lock 25% into Token-2022 GLDx via Seed Vault.",
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5 },
    });
    Alert.alert("Profit Alert Armed", "Native Seeker push notification triggers in 5 seconds.");
  };

  const activeQuote = quotes.find((q) => q.asset.id === selectedRwaId) ?? quotes[0];

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>SKIM · SEEKER</Text>
          <Text style={styles.sub}>Data by CoinGecko API · Solana Token-2022</Text>
        </View>
        <TouchableOpacity style={styles.connectBtn} onPress={handleConnectSeedVault}>
          <Text style={styles.connectTxt}>
            {session ? `${session.publicKeyBase58.slice(0, 4)}..${session.publicKeyBase58.slice(-4)}` : "Seed Vault"}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.tabs}>
        {(["receipt", "skim", "rail"] as const).map((t) => (
          <TouchableOpacity
            key={t}
            style={[styles.tabBtn, tab === t && styles.tabBtnActive]}
            onPress={() => setTab(t)}
          >
            <Text style={[styles.tabTxt, tab === t && styles.tabTxtActive]}>
              {t.toUpperCase()}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        {tab === "receipt" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Round-Trip Tax Audit</Text>
            <Text style={styles.cardDesc}>
              FIFO + wick-filtered MFE analysis via CoinGecko Solana Wallet API.
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Paste Solana wallet or connect Seed Vault..."
              placeholderTextColor="#6B7280"
              value={walletInput}
              onChangeText={setWalletInput}
              autoCapitalize="none"
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={handleAudit} disabled={loading}>
              {loading ? (
                <ActivityIndicator color="#052E16" />
              ) : (
                <Text style={styles.primaryTxt}>Audit Wallet</Text>
              )}
            </TouchableOpacity>

            {receipt && (
              <View style={styles.receiptBox}>
                <Text style={styles.mutedLabel}>ROUND-TRIP TAX ({receipt.receiptId})</Text>
                <Text style={styles.redBig}>
                  ${receipt.summary.totalRoundTripTaxUsd.toLocaleString()}
                </Text>
                <Text style={styles.cardDesc}>
                  {receipt.summary.roundTripRatioPct}% of peak gains given back across {receipt.summary.analyzedTokens} tokens
                </Text>
                {receipt.counterfactuals.slice(0, 2).map((c) => (
                  <View key={c.rwaSymbol} style={styles.rwaRow}>
                    <Text style={styles.rwaSym}>{c.rwaSymbol}</Text>
                    <Text style={styles.greenVal}>
                      ${c.currentValueUsd.toLocaleString()} ({c.estimatedUnitsOwned} units)
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {tab === "skim" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>1-Tap Perp-Protected Skim</Text>
            <Text style={styles.cardDesc}>
              Atomic VersionedTx: Ed25519 CoinGecko Attestation + Jupiter + Token-2022 RWA.
            </Text>
            <View style={styles.pillRow}>
              {quotes.slice(0, 4).map((q) => (
                <TouchableOpacity
                  key={q.asset.id}
                  style={[styles.pill, selectedRwaId === q.asset.id && styles.pillActive]}
                  onPress={() => setSelectedRwaId(q.asset.id)}
                >
                  <Text style={styles.pillTxt}>{q.asset.symbol}</Text>
                  <Text style={styles.pillSub}>{q.guardStatus}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {activeQuote && (
              <View style={styles.guardBox}>
                <Text style={styles.greenVal}>
                  {activeQuote.guardStatus} · Spread {activeQuote.spreadDislocationBps} bps · Mult {activeQuote.attestation.scaledUiMultiplier.toFixed(4)}x
                </Text>
                <Text style={styles.cardDesc}>{activeQuote.guardReason}</Text>
              </View>
            )}
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={usdcAmount}
              onChangeText={setUsdcAmount}
              placeholder="Amount in USDC"
              placeholderTextColor="#6B7280"
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={handleOneTapSkim} disabled={loading}>
              <Text style={styles.primaryTxt}>
                {loading ? "Composing..." : `Sign via Seed Vault → ${activeQuote?.asset.symbol ?? "GLDx"}`}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={scheduleProfitAlertDemo}>
              <Text style={styles.secondaryTxt}>Arm Seeker +50% Profit-Lock Push Alert</Text>
            </TouchableOpacity>
            {lastTxSig && (
              <Text style={styles.mutedLabel}>Settled tx: {lastTxSig}</Text>
            )}
          </View>
        )}

        {tab === "rail" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>24/7 Implied Open &amp; Token-2022</Text>
            <Text style={styles.cardDesc}>
              Live CoinGecko RWA + Stock-Perp fair value &amp; Solana RPC ScaledUiAmount state.
            </Text>
            {quotes.map((q) => (
              <View key={q.asset.id} style={styles.rwaRow}>
                <View>
                  <Text style={styles.rwaSym}>{q.asset.symbol}</Text>
                  <Text style={styles.mutedLabel}>
                    Mult {q.attestation.scaledUiMultiplier.toFixed(4)}x · {q.spreadDislocationBps} bps
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={styles.greenVal}>${q.perpFairPriceUsd.toFixed(2)}</Text>
                  <Text style={styles.mutedLabel}>{q.guardStatus}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#07090D" },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#1F2937",
  },
  brand: { color: "#10B981", fontWeight: "800", fontSize: 16, letterSpacing: 1.5 },
  sub: { color: "#9CA3AF", fontSize: 11, marginTop: 2 },
  connectBtn: {
    backgroundColor: "#10B981",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  connectTxt: { color: "#052E16", fontWeight: "700", fontSize: 12 },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#1F2937" },
  tabBtn: { flex: 1, paddingVertical: 12, alignItems: "center" },
  tabBtnActive: { borderBottomWidth: 2, borderBottomColor: "#10B981" },
  tabTxt: { color: "#9CA3AF", fontSize: 12, fontWeight: "700" },
  tabTxtActive: { color: "#FFFFFF" },
  body: { padding: 16, gap: 16 },
  card: {
    backgroundColor: "#0B1018",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1F2937",
    padding: 16,
    gap: 12,
  },
  cardTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "700" },
  cardDesc: { color: "#9CA3AF", fontSize: 12, lineHeight: 18 },
  input: {
    backgroundColor: "#07090D",
    borderWidth: 1,
    borderColor: "#374151",
    borderRadius: 10,
    padding: 12,
    color: "#FFFFFF",
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: "#10B981",
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: "center",
  },
  primaryTxt: { color: "#052E16", fontWeight: "800", fontSize: 14 },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: "#374151",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  secondaryTxt: { color: "#D1D5DB", fontWeight: "600", fontSize: 12 },
  receiptBox: {
    marginTop: 8,
    backgroundColor: "#07090D",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#1F2937",
    padding: 14,
    gap: 8,
  },
  mutedLabel: { color: "#6B7280", fontSize: 11 },
  redBig: { color: "#F87171", fontSize: 32, fontWeight: "800" },
  rwaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#1F2937",
  },
  rwaSym: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  greenVal: { color: "#10B981", fontWeight: "700", fontSize: 13 },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: {
    flex: 1,
    minWidth: "45%",
    backgroundColor: "#07090D",
    borderWidth: 1,
    borderColor: "#374151",
    borderRadius: 10,
    padding: 10,
  },
  pillActive: { borderColor: "#10B981", backgroundColor: "#064E3B44" },
  pillTxt: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  pillSub: { color: "#10B981", fontSize: 10, marginTop: 2 },
  guardBox: {
    backgroundColor: "#064E3B33",
    borderColor: "#10B98155",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
});
