import { NextRequest, NextResponse } from "next/server";
import {
  logStepFailure,
  toSafeUserError,
  validateBuilderRegistration,
} from "@skim/core";
import {
  listBuilderCodes,
  listRecentExecutions,
  upsertBuilderCode,
} from "@/lib/builder-store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [builders, executions] = await Promise.all([
      listBuilderCodes(),
      listRecentExecutions(),
    ]);

    const totals = builders.reduce(
      (acc, b) => {
        acc.tradesRouted += b.tradesRouted;
        acc.volumeUsd += b.volumeUsd;
        acc.protocolFeesEarnedUsd += b.protocolFeesEarnedUsd;
        acc.builderFeesEarnedUsd += b.builderFeesEarnedUsd;
        return acc;
      },
      {
        tradesRouted: 0,
        volumeUsd: 0,
        protocolFeesEarnedUsd: 0,
        builderFeesEarnedUsd: 0,
      }
    );

    return NextResponse.json({
      attribution: "Data by CoinGecko API",
      builders,
      recentExecutions: executions.slice(0, 20),
      totals: {
        buildersCount: builders.length,
        tradesRouted: totals.tradesRouted,
        volumeUsd: Number(totals.volumeUsd.toFixed(2)),
        protocolFeesEarnedUsd: Number(totals.protocolFeesEarnedUsd.toFixed(4)),
        builderFeesEarnedUsd: Number(totals.builderFeesEarnedUsd.toFixed(4)),
      },
    });
  } catch (err) {
    logStepFailure("api:builders_get", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not load builder rail ledger") },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      code?: string;
      displayName?: string;
      feeWallet?: string;
      builderFeeBps?: number;
    };

    if (!body.code || !body.feeWallet) {
      return NextResponse.json(
        { error: "code and feeWallet (Solana address) are required." },
        { status: 400 }
      );
    }

    const validated = validateBuilderRegistration({
      code: body.code,
      displayName: body.displayName ?? body.code,
      feeWallet: body.feeWallet,
      builderFeeBps: body.builderFeeBps,
    });

    const saved = await upsertBuilderCode(validated);
    return NextResponse.json({
      attribution: "Data by CoinGecko API",
      builder: saved,
    });
  } catch (err) {
    logStepFailure("api:builders_post", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not register builder code") },
      { status: 400 }
    );
  }
}
