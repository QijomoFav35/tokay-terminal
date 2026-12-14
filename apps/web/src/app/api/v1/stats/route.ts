import { NextRequest, NextResponse } from "next/server";
import { toSafeUserError } from "@skim/core";
import { getProtocolStats, incrementUsageStat } from "@/lib/usage";

export const dynamic = "force-dynamic";

export async function GET() {
  const stats = await getProtocolStats();
  return NextResponse.json({
    attribution: "Data by CoinGecko API",
    stats,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { event?: string; txSignature?: string };
    if (body.event === "settled" && body.txSignature) {
      await incrementUsageStat("txsSettled", 1);
    }
    const stats = await getProtocolStats();
    return NextResponse.json({ ok: true, stats });
  } catch (err) {
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not update stats") },
      { status: 400 }
    );
  }
}
