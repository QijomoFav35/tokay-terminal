import { NextResponse } from "next/server";
import { schedulerStatus } from "@/lib/arena";

export const dynamic = "force-dynamic";

export function GET() {
  const s = schedulerStatus();
  return NextResponse.json({ ok: true, scheduler: s.started, configured: s.configured, error: s.error, lastRound: s.lastRound, lastSettle: s.lastSettle });
}
