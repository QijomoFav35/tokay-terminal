import type { ArenaPick } from "@skim/core";
import { logStepFailure } from "@skim/core";

const memoryArenaPicks: ArenaPick[] = [];

function getUpstash(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL ?? "").trim().replace(/\/$/, "");
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

export async function recordArenaPick(pick: ArenaPick): Promise<void> {
  memoryArenaPicks.unshift(pick);
  if (memoryArenaPicks.length > 80) memoryArenaPicks.length = 80;

  const up = getUpstash();
  if (!up) return;
  try {
    await fetch(`${up.url}/lpush/skim:arena:picks`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${up.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([JSON.stringify(pick)]),
      signal: AbortSignal.timeout(4_000),
    });
  } catch (err) {
    logStepFailure("store:arena_pick", err);
  }
}

export async function listExternalArenaPicks(): Promise<ArenaPick[]> {
  const up = getUpstash();
  if (!up) return [...memoryArenaPicks];
  try {
    const res = await fetch(`${up.url}/lrange/skim:arena:picks/0/49`, {
      headers: { Authorization: `Bearer ${up.token}` },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return [...memoryArenaPicks];
    const json = (await res.json()) as { result?: string[] };
    const parsed = (json.result ?? [])
      .map((s) => {
        try {
          return JSON.parse(s) as ArenaPick;
        } catch {
          return null;
        }
      })
      .filter((p): p is ArenaPick => p !== null);
    return parsed.length > 0 ? parsed : [...memoryArenaPicks];
  } catch (err) {
    logStepFailure("store:list_arena_picks", err);
    return [...memoryArenaPicks];
  }
}
