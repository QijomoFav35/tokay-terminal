import { NextResponse } from "next/server";
import { stat, mkdir, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { proofArchives } from "@tokay/agents";
import { schedulerStatus } from "@/lib/arena";

export const dynamic = "force-dynamic";

/**
 * Where proofs are stored, without revealing anything private: the data
 * folder, whether it sits on its own mounted volume (a different device from
 * its parent folder, which is how a persistent disk appears), how many
 * snapshots it holds, and how many verified originals ship read-only.
 */
async function storage() {
  const dataDir = resolve(process.env.DATA_DIR ?? "./data");
  try {
    await mkdir(`${dataDir}/backtests`, { recursive: true });
    const [d, parent] = await Promise.all([stat(dataDir), stat(dirname(dataDir))]);
    const stored = (await readdir(`${dataDir}/backtests`)).filter((n) => n.endsWith(".json")).length;
    const archived = (await Promise.all(proofArchives(process.env.PROOF_ARCHIVE_DIR).map((a) => readdir(a).catch(() => [])))).flat().filter((n) => n.endsWith(".json")).length;
    return { dataDir, ownVolume: d.dev !== parent.dev, storedSnapshots: stored, archivedOriginals: archived };
  } catch (e) {
    return { dataDir, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function GET() {
  const s = schedulerStatus();
  return NextResponse.json({ ok: true, scheduler: s.started, configured: s.configured, error: s.error, lastRound: s.lastRound, lastSettle: s.lastSettle, storage: await storage() });
}
