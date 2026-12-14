import { logStepFailure } from "@skim/core";

export interface ProtocolStats {
  receiptsAudited: number;
  txsComposed: number;
  txsSettled: number;
  mcpCalls: number;
  storageMode: "upstash_redis" | "memory_fallback";
  updatedAt: string;
}

const memoryCounters = {
  receiptsAudited: 0,
  txsComposed: 0,
  txsSettled: 0,
  mcpCalls: 0,
};

function getUpstashConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL ?? "").trim().replace(/\/$/, "");
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

/**
 * Increments a persisted protocol counter (Stock Port Rules 6 & 8:
 * persists across deploys via Upstash Redis REST when configured; never fails silently).
 */
export async function incrementUsageStat(
  metric: keyof typeof memoryCounters,
  delta = 1
): Promise<void> {
  memoryCounters[metric] += delta;
  const upstash = getUpstashConfig();
  if (!upstash) return;

  try {
    const res = await fetch(
      `${upstash.url}/incrby/skim:stats:${metric}/${delta}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${upstash.token}` },
        signal: AbortSignal.timeout(4_000),
      }
    );
    if (!res.ok) {
      logStepFailure("usage:upstash_incr", new Error(`HTTP ${res.status}`), {
        metric,
      });
    }
  } catch (err) {
    logStepFailure("usage:upstash_incr", err, { metric });
  }
}

export async function getProtocolStats(): Promise<ProtocolStats> {
  const upstash = getUpstashConfig();
  if (!upstash) {
    return {
      ...memoryCounters,
      storageMode: "memory_fallback",
      updatedAt: new Date().toISOString(),
    };
  }

  try {
    const keys = [
      "skim:stats:receiptsAudited",
      "skim:stats:txsComposed",
      "skim:stats:txsSettled",
      "skim:stats:mcpCalls",
    ];
    const res = await fetch(`${upstash.url}/mget/${keys.join("/")}`, {
      headers: { Authorization: `Bearer ${upstash.token}` },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) {
      throw new Error(`Upstash MGET HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: Array<string | number | null> };
    const vals = json.result ?? [];
    return {
      receiptsAudited: Number(vals[0] ?? 0) || memoryCounters.receiptsAudited,
      txsComposed: Number(vals[1] ?? 0) || memoryCounters.txsComposed,
      txsSettled: Number(vals[2] ?? 0) || memoryCounters.txsSettled,
      mcpCalls: Number(vals[3] ?? 0) || memoryCounters.mcpCalls,
      storageMode: "upstash_redis",
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    logStepFailure("usage:upstash_read", err);
    return {
      ...memoryCounters,
      storageMode: "memory_fallback",
      updatedAt: new Date().toISOString(),
    };
  }
}
