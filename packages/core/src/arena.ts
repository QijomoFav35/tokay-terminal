import { sha256Canonical, signEd25519Message } from "./attestation.js";
import { CoinGeckoClient } from "./coingecko.js";
import { computeRwaFairValue } from "./fairvalue.js";
import type { ApiCitation } from "./types.js";

export interface ArenaCompetitor {
  id: string;
  name: string;
  kind: "demo_agent" | "external_agent" | "human";
  ownerLabel: string;
  strategySummary: string;
}

export interface ArenaDecisionStep {
  tsOffsetMs: number;
  source: string;
  observation: string;
}

export interface ArenaPick {
  pickId: string;
  roundId: string;
  competitor: ArenaCompetitor;
  choice: "A" | "B";
  choiceLabel: string;
  confidencePct: number;
  rationale: string;
  replaySteps: ArenaDecisionStep[];
  submittedAtIso: string;
  signatureHex: string;
}

export interface ArenaRound {
  roundId: string;
  category: "weekend_rwa" | "macro_duel" | "solana_majors";
  title: string;
  question: string;
  optionA: {
    label: string;
    symbol: string;
    priceUsd: number;
    metricLabel: string;
  };
  optionB: {
    label: string;
    symbol: string;
    priceUsd: number;
    metricLabel: string;
  };
  status: "LIVE";
  startedAtIso: string;
  resolvesAtIso: string;
  secondsRemaining: number;
  picks: ArenaPick[];
  votesA: number;
  votesB: number;
}

export interface LiveArenaSnapshot {
  generatedAt: string;
  activeRoundsCount: number;
  scoringModel: "zero_stake_accuracy_benchmark";
  rounds: ArenaRound[];
  citations: ApiCitation[];
}

const DEMO_AGENTS: ArenaCompetitor[] = [
  {
    id: "agent_perp_arb",
    name: "Perp-Arb",
    kind: "demo_agent",
    ownerLabel: "Demo bot (CoinGecko rules)",
    strategySummary: "Follows CoinGecko 24/7 RWA stock-perp momentum and OI",
  },
  {
    id: "agent_spread_hawk",
    name: "Spread-Hawk",
    kind: "demo_agent",
    ownerLabel: "Demo bot (CoinGecko rules)",
    strategySummary: "Favors tighter Solana DEX spreads vs perp fair value",
  },
  {
    id: "agent_macro_rotator",
    name: "Macro-Rotator",
    kind: "demo_agent",
    ownerLabel: "Demo bot (CoinGecko rules)",
    strategySummary: "Compares 24h momentum across Gold, BTC, and Solana majors",
  },
  {
    id: "agent_mean_revert",
    name: "Mean-Revert",
    kind: "demo_agent",
    ownerLabel: "Demo bot (CoinGecko rules)",
    strategySummary: "Fades overextended 24h leaders into mean reversion",
  },
];

function makeSignedPick(
  roundId: string,
  competitor: ArenaCompetitor,
  choice: "A" | "B",
  choiceLabel: string,
  confidencePct: number,
  rationale: string,
  replaySteps: ArenaDecisionStep[],
  submittedAtIso: string
): ArenaPick {
  const digest = sha256Canonical({
    roundId,
    competitorId: competitor.id,
    choice,
    submittedAtIso,
  });
  const signed = signEd25519Message(`ARENA_PICK_V1:${digest.slice(0, 32)}`);
  return {
    pickId: `pk_${digest.slice(0, 10)}`,
    roundId,
    competitor,
    choice,
    choiceLabel,
    confidencePct,
    rationale,
    replaySteps,
    submittedAtIso,
    signatureHex: signed.signatureHex,
  };
}

/**
 * Honest zero-stake Live Skill Arena strictly on unmanipulable, deep-liquidity assets
 * (NVDAx vs TSLAx, Gold vs Bitcoin, SOL vs JUP) — zero fake SOL pots, zero dev self-rug risk.
 */
export async function fetchLiveArenaSnapshot(
  cgClient?: CoinGeckoClient,
  externalPicks: ArenaPick[] = []
): Promise<LiveArenaSnapshot> {
  const cg = cgClient ?? new CoinGeckoClient();
  const citations: ApiCitation[] = [];

  const [nvdaFv, tslaFv, goldFv, simpleRes] = await Promise.all([
    computeRwaFairValue("nvda-nvdax", { cgClient: cg, skipJupiterQuote: true }).catch(
      () => null
    ),
    computeRwaFairValue("tsla-tslax", { cgClient: cg, skipJupiterQuote: true }).catch(
      () => null
    ),
    computeRwaFairValue("gold-gldx", { cgClient: cg, skipJupiterQuote: true }).catch(
      () => null
    ),
    cg.hasProKey
      ? cg.getSimplePrices(["bitcoin", "solana", "jupiter-exchange-solana"]).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (nvdaFv) citations.push(...nvdaFv.citations);
  if (tslaFv) citations.push(...tslaFv.citations);
  if (goldFv) citations.push(...goldFv.citations);
  if (simpleRes) citations.push(simpleRes.citation);

  const now = Date.now();
  const fourHourStart = Math.floor(now / (4 * 3600_000)) * (4 * 3600_000);
  const fourHourEnd = fourHourStart + 4 * 3600_000;
  const hourStart = Math.floor(now / 3600_000) * 3600_000;
  const hourEnd = hourStart + 3600_000;

  const rounds: ArenaRound[] = [];

  // Round 1: NVDAx vs TSLAx (24/7 Token-2022 Equities — impossible to self-rug)
  if (nvdaFv && tslaFv) {
    const roundId = `rwa_nvda_tsla_${Math.floor(fourHourStart / (4 * 3600_000))}`;
    const gapChoice: "A" | "B" =
      nvdaFv.impliedOpenGapPct >= tslaFv.impliedOpenGapPct ? "A" : "B";
    const spreadChoice: "A" | "B" =
      nvdaFv.spreadDislocationBps <= tslaFv.spreadDislocationBps ? "A" : "B";
    const revertChoice: "A" | "B" = gapChoice === "A" ? "B" : "A";

    const botPicks: ArenaPick[] = [
      makeSignedPick(
        roundId,
        DEMO_AGENTS[0],
        gapChoice,
        gapChoice === "A" ? "Nvidia (NVDAx)" : "Tesla (TSLAx)",
        76,
        `Stronger 24/7 CoinGecko stock-perp momentum (NVDA OI $${Math.round(nvdaFv.openInterestUsd / 1e6)}M).`,
        [
          {
            tsOffsetMs: 110,
            source: "CoinGecko /derivatives/underlyings",
            observation: `NVDAx $${nvdaFv.perpFairPriceUsd.toFixed(2)} (gap ${nvdaFv.impliedOpenGapPct.toFixed(2)}%)`,
          },
          {
            tsOffsetMs: 220,
            source: "CoinGecko /derivatives/underlyings",
            observation: `TSLAx $${tslaFv.perpFairPriceUsd.toFixed(2)} (gap ${tslaFv.impliedOpenGapPct.toFixed(2)}%)`,
          },
        ],
        new Date(fourHourStart + 15_000).toISOString()
      ),
      makeSignedPick(
        roundId,
        DEMO_AGENTS[1],
        spreadChoice,
        spreadChoice === "A" ? "Nvidia (NVDAx)" : "Tesla (TSLAx)",
        69,
        `Tighter Solana DEX spread (${spreadChoice === "A" ? nvdaFv.spreadDislocationBps : tslaFv.spreadDislocationBps} bps vs perp).`,
        [
          {
            tsOffsetMs: 140,
            source: "CoinGecko + Solana DEX",
            observation: `NVDAx ${nvdaFv.spreadDislocationBps} bps vs TSLAx ${tslaFv.spreadDislocationBps} bps`,
          },
        ],
        new Date(fourHourStart + 38_000).toISOString()
      ),
      makeSignedPick(
        roundId,
        DEMO_AGENTS[3],
        revertChoice,
        revertChoice === "A" ? "Nvidia (NVDAx)" : "Tesla (TSLAx)",
        61,
        `Fading the current 24h leader into the next 4h session.`,
        [
          {
            tsOffsetMs: 180,
            source: "Rule: mean_reversion",
            observation: `Counter-position against current implied-open leader.`,
          },
        ],
        new Date(fourHourStart + 62_000).toISOString()
      ),
    ];

    const merged = [
      ...botPicks,
      ...externalPicks.filter((p) => p.roundId === roundId),
    ];
    rounds.push({
      roundId,
      category: "weekend_rwa",
      title: "Nvidia vs Tesla (24/7)",
      question: "Which stock outperforms over this 4-hour 24/7 CoinGecko session?",
      optionA: {
        label: "Nvidia (NVDAx)",
        symbol: "NVDAx",
        priceUsd: nvdaFv.perpFairPriceUsd,
        metricLabel: `24/7 perp · ${nvdaFv.spreadDislocationBps} bps spread`,
      },
      optionB: {
        label: "Tesla (TSLAx)",
        symbol: "TSLAx",
        priceUsd: tslaFv.perpFairPriceUsd,
        metricLabel: `24/7 perp · ${tslaFv.spreadDislocationBps} bps spread`,
      },
      status: "LIVE",
      startedAtIso: new Date(fourHourStart).toISOString(),
      resolvesAtIso: new Date(fourHourEnd).toISOString(),
      secondsRemaining: Math.max(1, Math.floor((fourHourEnd - now) / 1000)),
      picks: merged,
      votesA: merged.filter((p) => p.choice === "A").length,
      votesB: merged.filter((p) => p.choice === "B").length,
    });
  }

  // Round 2: Gold vs Bitcoin (Macro Safe-Haven Duel)
  const btcPrice = simpleRes?.prices?.bitcoin?.usd ?? 0;
  const btc24h = simpleRes?.prices?.bitcoin?.usd_24h_change ?? 0;
  if (goldFv && btcPrice > 0) {
    const roundId = `macro_gold_btc_${Math.floor(fourHourStart / (4 * 3600_000))}`;
    const gold24h = goldFv.impliedOpenGapPct;
    const momChoice: "A" | "B" = gold24h >= btc24h ? "A" : "B";
    const fadeChoice: "A" | "B" = momChoice === "A" ? "B" : "A";

    const botPicks: ArenaPick[] = [
      makeSignedPick(
        roundId,
        DEMO_AGENTS[2],
        momChoice,
        momChoice === "A" ? "Gold (GLDx)" : "Bitcoin (BTC)",
        71,
        `Higher 24h momentum (Gold ${gold24h.toFixed(2)}% vs BTC ${btc24h.toFixed(2)}%).`,
        [
          {
            tsOffsetMs: 120,
            source: "CoinGecko /rwas & /simple/price",
            observation: `GLDx $${goldFv.perpFairPriceUsd.toFixed(2)} vs BTC $${Math.round(btcPrice).toLocaleString()} (${btc24h.toFixed(2)}%)`,
          },
        ],
        new Date(fourHourStart + 24_000).toISOString()
      ),
      makeSignedPick(
        roundId,
        DEMO_AGENTS[3],
        fadeChoice,
        fadeChoice === "A" ? "Gold (GLDx)" : "Bitcoin (BTC)",
        62,
        `Mean reversion play into the lagging safe-haven asset.`,
        [
          {
            tsOffsetMs: 170,
            source: "Rule: relative_value",
            observation: `Backed ${fadeChoice === "A" ? "Gold" : "Bitcoin"} on relative lag.`,
          },
        ],
        new Date(fourHourStart + 51_000).toISOString()
      ),
    ];

    const merged = [
      ...botPicks,
      ...externalPicks.filter((p) => p.roundId === roundId),
    ];
    rounds.push({
      roundId,
      category: "macro_duel",
      title: "Gold vs Bitcoin",
      question: "Which safe-haven asset leads over the next 4 hours?",
      optionA: {
        label: "Gold (GLDx)",
        symbol: "GLDx",
        priceUsd: goldFv.perpFairPriceUsd,
        metricLabel: `OI $${(goldFv.openInterestUsd / 1e9).toFixed(2)}B`,
      },
      optionB: {
        label: "Bitcoin (BTC)",
        symbol: "BTC",
        priceUsd: btcPrice,
        metricLabel: `24h ${btc24h >= 0 ? "+" : ""}${btc24h.toFixed(2)}%`,
      },
      status: "LIVE",
      startedAtIso: new Date(fourHourStart).toISOString(),
      resolvesAtIso: new Date(fourHourEnd).toISOString(),
      secondsRemaining: Math.max(1, Math.floor((fourHourEnd - now) / 1000)),
      picks: merged,
      votesA: merged.filter((p) => p.choice === "A").length,
      votesB: merged.filter((p) => p.choice === "B").length,
    });
  }

  // Round 3: SOL vs JUP (Solana Majors 1-Hour Sprint)
  const solPrice = simpleRes?.prices?.solana?.usd ?? 0;
  const sol24h = simpleRes?.prices?.solana?.usd_24h_change ?? 0;
  const jupPrice = simpleRes?.prices?.["jupiter-exchange-solana"]?.usd ?? 0;
  const jup24h = simpleRes?.prices?.["jupiter-exchange-solana"]?.usd_24h_change ?? 0;
  if (solPrice > 0 && jupPrice > 0) {
    const roundId = `sol_jup_${Math.floor(hourStart / 3600_000)}`;
    const leadChoice: "A" | "B" = sol24h >= jup24h ? "A" : "B";
    const botPicks: ArenaPick[] = [
      makeSignedPick(
        roundId,
        DEMO_AGENTS[2],
        leadChoice,
        leadChoice === "A" ? "Solana (SOL)" : "Jupiter (JUP)",
        68,
        `Leading 24h CoinGecko spot return (SOL ${sol24h.toFixed(2)}% vs JUP ${jup24h.toFixed(2)}%).`,
        [
          {
            tsOffsetMs: 95,
            source: "CoinGecko /simple/price",
            observation: `SOL $${solPrice.toFixed(2)} (${sol24h.toFixed(2)}%) vs JUP $${jupPrice.toFixed(3)} (${jup24h.toFixed(2)}%)`,
          },
        ],
        new Date(hourStart + 20_000).toISOString()
      ),
    ];

    const merged = [
      ...botPicks,
      ...externalPicks.filter((p) => p.roundId === roundId),
    ];
    rounds.push({
      roundId,
      category: "solana_majors",
      title: "SOL vs JUP (1h)",
      question: "Which Solana major outperforms this hour on CoinGecko?",
      optionA: {
        label: "Solana (SOL)",
        symbol: "SOL",
        priceUsd: solPrice,
        metricLabel: `24h ${sol24h >= 0 ? "+" : ""}${sol24h.toFixed(2)}%`,
      },
      optionB: {
        label: "Jupiter (JUP)",
        symbol: "JUP",
        priceUsd: jupPrice,
        metricLabel: `24h ${jup24h >= 0 ? "+" : ""}${jup24h.toFixed(2)}%`,
      },
      status: "LIVE",
      startedAtIso: new Date(hourStart).toISOString(),
      resolvesAtIso: new Date(hourEnd).toISOString(),
      secondsRemaining: Math.max(1, Math.floor((hourEnd - now) / 1000)),
      picks: merged,
      votesA: merged.filter((p) => p.choice === "A").length,
      votesB: merged.filter((p) => p.choice === "B").length,
    });
  }

  return {
    generatedAt: new Date(now).toISOString(),
    activeRoundsCount: rounds.length,
    scoringModel: "zero_stake_accuracy_benchmark",
    rounds,
    citations: Array.from(
      new Map(citations.map((c) => [`${c.source}:${c.endpoint}`, c])).values()
    ),
  };
}
