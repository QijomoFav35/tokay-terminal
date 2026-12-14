import { NextResponse } from "next/server";
import { loadArena, recentLogs } from "@/lib/arena";

export const dynamic = "force-dynamic";

/** The leaderboard and calls as JSON, rebuilt from the arena program's accounts. */
export async function GET() {
  const view = await loadArena();
  if (!view) return NextResponse.json({ error: "arena not reachable" }, { status: 503 });
  const json = JSON.stringify(
    { ...view, logs: recentLogs() },
    (_k, v) => (typeof v === "bigint" ? v.toString() : v && v.type === "Buffer" ? Buffer.from(v.data).toString("hex") : v),
  );
  return new NextResponse(json, { headers: { "content-type": "application/json" } });
}
