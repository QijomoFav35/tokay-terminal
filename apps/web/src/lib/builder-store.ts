import {
  calculateBuilderFeeSplit,
  logStepFailure,
  normalizeBuilderCode,
  PROTOCOL_BASE_FEE_BPS,
  type BuilderCodeProfile,
} from "@skim/core";

export interface ExecutionProofTrace {
  expectedOutputUi: number;
  simCu: number | null;
  bufferedCu: number;
  scaledUiMultiplier: number;
  spreadDislocationBps: number;
  ed25519Digest: string;
  jupiterApiVersion: string;
  x402Status: string;
}

export interface RoutedExecutionRecord {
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
  trace?: ExecutionProofTrace;
  createdAtIso: string;
}

const DEFAULT_PROTOCOL_BUILDER: BuilderCodeProfile = {
  code: "DIRECT",
  displayName: "AgentRail Native Runtime",
  feeWallet:
    (process.env.SKIM_FEE_WALLET ?? "").trim() ||
    "DJqXxfMgGjvxBGxdzg56vDy5PRTzQyiVkCYm88irGECL",
  builderFeeBps: 10,
  protocolFeeBps: PROTOCOL_BASE_FEE_BPS,
  totalFeeBps: PROTOCOL_BASE_FEE_BPS + 10,
  createdAtIso: "2026-12-13T00:00:00.000Z",
  tradesRouted: 0,
  volumeUsd: 0,
  builderFeesEarnedUsd: 0,
  protocolFeesEarnedUsd: 0,
};

const memoryBuilders = new Map<string, BuilderCodeProfile>([
  [DEFAULT_PROTOCOL_BUILDER.code, { ...DEFAULT_PROTOCOL_BUILDER }],
]);
const memoryExecutions: RoutedExecutionRecord[] = [];

function getUpstash(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL ?? "").trim().replace(/\/$/, "");
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

export async function upsertBuilderCode(
  profile: BuilderCodeProfile
): Promise<BuilderCodeProfile> {
  const existing = memoryBuilders.get(profile.code);
  const merged: BuilderCodeProfile = existing
    ? {
        ...existing,
        displayName: profile.displayName,
        feeWallet: profile.feeWallet,
        builderFeeBps: profile.builderFeeBps,
        totalFeeBps: profile.protocolFeeBps + profile.builderFeeBps,
      }
    : profile;

  memoryBuilders.set(merged.code, merged);

  const up = getUpstash();
  if (up) {
    try {
      await fetch(`${up.url}/hset/agentrail:builders`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${up.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([merged.code, JSON.stringify(merged)]),
        signal: AbortSignal.timeout(4_000),
      });
    } catch (err) {
      logStepFailure("store:upsert_builder", err);
    }
  }
  return merged;
}

export async function listBuilderCodes(): Promise<BuilderCodeProfile[]> {
  const up = getUpstash();
  if (up) {
    try {
      const res = await fetch(`${up.url}/hvals/agentrail:builders`, {
        headers: { Authorization: `Bearer ${up.token}` },
        signal: AbortSignal.timeout(4_000),
      });
      if (res.ok) {
        const json = (await res.json()) as { result?: string[] };
        for (const raw of json.result ?? []) {
          try {
            const parsed = JSON.parse(raw) as BuilderCodeProfile;
            if (parsed?.code) memoryBuilders.set(parsed.code, parsed);
          } catch {
            // ignore malformed entry
          }
        }
      }
    } catch (err) {
      logStepFailure("store:list_builders", err);
    }
  }

  return Array.from(memoryBuilders.values()).sort(
    (a, b) => b.volumeUsd - a.volumeUsd || b.tradesRouted - a.tradesRouted
  );
}

export async function getBuilderCode(
  rawCode?: string
): Promise<BuilderCodeProfile> {
  const list = await listBuilderCodes();
  if (!rawCode) {
    return (
      list.find((b) => b.code === DEFAULT_PROTOCOL_BUILDER.code) ??
      DEFAULT_PROTOCOL_BUILDER
    );
  }
  try {
    const normalized = normalizeBuilderCode(rawCode);
    return (
      list.find((b) => b.code === normalized) ?? DEFAULT_PROTOCOL_BUILDER
    );
  } catch {
    return DEFAULT_PROTOCOL_BUILDER;
  }
}

export async function recordRoutedExecution(params: {
  builderCode?: string;
  agentWallet: string;
  symbol: string;
  notionalUsd: number;
  mode: "mainnet_sim" | "mainnet_live";
  simulationOk: boolean;
  txSignature?: string;
  trace?: ExecutionProofTrace;
}): Promise<RoutedExecutionRecord> {
  const builder = await getBuilderCode(params.builderCode);
  const split = calculateBuilderFeeSplit(
    params.notionalUsd,
    builder.builderFeeBps,
    builder.protocolFeeBps
  );

  // Only credit volume/fees for real, landed mainnet transactions.
  // Simulations (including the read-only heartbeat) never count as earned fees.
  if (params.mode === "mainnet_live" && params.txSignature && params.simulationOk) {
    builder.tradesRouted += 1;
    builder.volumeUsd = Number((builder.volumeUsd + params.notionalUsd).toFixed(2));
    builder.builderFeesEarnedUsd = Number(
      (builder.builderFeesEarnedUsd + split.builderFeeUsd).toFixed(4)
    );
    builder.protocolFeesEarnedUsd = Number(
      (builder.protocolFeesEarnedUsd + split.protocolFeeUsd).toFixed(4)
    );
    await upsertBuilderCode(builder);
  }

  const record: RoutedExecutionRecord = {
    executionId: `ex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    builderCode: builder.code,
    agentWallet: params.agentWallet,
    symbol: params.symbol,
    notionalUsd: Number(params.notionalUsd.toFixed(2)),
    protocolFeeUsd: split.protocolFeeUsd,
    builderFeeUsd: split.builderFeeUsd,
    mode: params.mode,
    simulationOk: params.simulationOk,
    txSignature: params.txSignature,
    trace: params.trace,
    createdAtIso: new Date().toISOString(),
  };

  memoryExecutions.unshift(record);
  if (memoryExecutions.length > 60) memoryExecutions.length = 60;

  const up = getUpstash();
  if (up) {
    try {
      await fetch(`${up.url}/lpush/agentrail:executions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${up.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([JSON.stringify(record)]),
        signal: AbortSignal.timeout(4_000),
      });
    } catch (err) {
      logStepFailure("store:record_execution", err);
    }
  }

  return record;
}

export async function listRecentExecutions(): Promise<RoutedExecutionRecord[]> {
  const up = getUpstash();
  if (!up) return [...memoryExecutions];
  try {
    const res = await fetch(`${up.url}/lrange/agentrail:executions/0/29`, {
      headers: { Authorization: `Bearer ${up.token}` },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return [...memoryExecutions];
    const json = (await res.json()) as { result?: string[] };
    const parsed = (json.result ?? [])
      .map((s) => {
        try {
          return JSON.parse(s) as RoutedExecutionRecord;
        } catch {
          return null;
        }
      })
      .filter((r): r is RoutedExecutionRecord => r !== null);
    return parsed.length > 0 ? parsed : [...memoryExecutions];
  } catch (err) {
    logStepFailure("store:list_executions", err);
    return [...memoryExecutions];
  }
}
