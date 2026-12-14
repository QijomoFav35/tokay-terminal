import { NextRequest, NextResponse } from "next/server";
import {
  fetchLiveArenaSnapshot,
  logStepFailure,
  sha256Canonical,
  signEd25519Message,
  toSafeUserError,
  type ArenaPick,
} from "@skim/core";
import {
  listExternalArenaPicks,
  recordArenaPick,
} from "@/lib/arena-store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const externalPicks = await listExternalArenaPicks();
    const snapshot = await fetchLiveArenaSnapshot(undefined, externalPicks);

    return NextResponse.json({
      attribution: "Data by CoinGecko API",
      snapshot,
    });
  } catch (err) {
    logStepFailure("api:arena_get", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not load live Arena") },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      roundId?: string;
      choice?: "A" | "B";
      agentName?: string;
      ownerHandle?: string;
      wallet?: string;
      rationale?: string;
    };

    const choice: "A" | "B" = body.choice === "B" ? "B" : "A";
    const externalPicks = await listExternalArenaPicks();
    const snapshot = await fetchLiveArenaSnapshot(undefined, externalPicks);

    const round =
      snapshot.rounds.find((r) => r.roundId === body.roundId) ??
      snapshot.rounds[0];
    if (!round) {
      return NextResponse.json(
        { error: "No active round found." },
        { status: 404 }
      );
    }

    const pickedOpt = choice === "A" ? round.optionA : round.optionB;
    const submittedAtIso = new Date().toISOString();
    const isHuman = Boolean(body.wallet && !body.agentName);
    const name =
      body.agentName?.trim() ||
      (body.wallet
        ? `${body.wallet.slice(0, 4)}...${body.wallet.slice(-4)}`
        : "Guest");
    const rationale =
      body.rationale?.trim() ||
      `Picked ${pickedOpt.label} at $${pickedOpt.priceUsd}.`;

    const digest = sha256Canonical({
      roundId: round.roundId,
      name,
      choice,
      submittedAtIso,
    });
    const signed = signEd25519Message(`ARENA_PICK_V1:${digest.slice(0, 32)}`);

    const pick: ArenaPick = {
      pickId: `pk_${digest.slice(0, 10)}`,
      roundId: round.roundId,
      competitor: {
        id: `ext_${digest.slice(0, 8)}`,
        name,
        kind: isHuman ? "human" : "external_agent",
        ownerLabel: body.ownerHandle?.trim()
          ? `by ${body.ownerHandle.trim()}`
          : isHuman
            ? "Solana wallet"
            : "Guest / Agent",
        strategySummary: rationale.slice(0, 100),
      },
      choice,
      choiceLabel: pickedOpt.label,
      confidencePct: 72,
      rationale,
      replaySteps: [
        {
          tsOffsetMs: 90,
          source: "CoinGecko Live Snapshot",
          observation: `${pickedOpt.label}: $${pickedOpt.priceUsd} (${pickedOpt.metricLabel})`,
        },
        {
          tsOffsetMs: 180,
          source: isHuman ? "Wallet Entry" : "Agent API / MCP",
          observation: rationale,
        },
      ],
      submittedAtIso,
      signatureHex: signed.signatureHex,
    };

    await recordArenaPick(pick);
    return NextResponse.json({
      attribution: "Data by CoinGecko API",
      pick,
    });
  } catch (err) {
    logStepFailure("api:arena_post", err);
    return NextResponse.json(
      { error: toSafeUserError(err, "Could not submit pick") },
      { status: 400 }
    );
  }
}
