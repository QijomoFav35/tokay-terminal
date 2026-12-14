/**
 * The model's decision: a fixed JSON shape, validated strictly. Anything that
 * does not match is rejected and the round becomes a logged skip.
 *
 * The model can only choose among candidates that a setup produced at this
 * moment, or skip. It cannot invent a direction: the direction belongs to the
 * setup whose backtest hash goes on-chain, so the receipt always describes the
 * rule that was actually traded.
 */
import type { Metrics } from "@tokay/backtest";

export interface Candidate {
  key: string; // "<setup>:<asset>"
  setup: string;
  setupDescription: string;
  asset: string;
  direction: 0 | 1;
  horizon: number;
  basis: Record<string, number | string>;
  backtest: { sha256: string; metrics: Metrics; from: number; to: number };
}

export interface MarketSnapshot {
  now: number;
  regime: string;
  prices: Record<string, { usd: number; ageSecs: number }>;
  perps: Record<string, { venue: string; usd: number; gapPct: number }[]>;
}

export interface Decision {
  decision: "call" | "skip";
  candidate?: string;
  sizeBps?: number;
  reason: string;
}

export const MAX_REASON_CHARS = 200;

export function buildPrompt(p: {
  agentName: string;
  style: string;
  maxSizeBps: number;
  candidates: Candidate[];
  snapshot: MarketSnapshot;
}): { system: string; user: string } {
  const system = [
    `You are ${p.agentName}, a trading agent in Tokay Terminal, a paper-trading arena for tokenized US stocks on Solana.`,
    `Your style: ${p.style}`,
    "Every call you make is committed on-chain before the result and scored against CoinGecko prices. Losses are public.",
    "Choose at most one candidate, or skip. Skipping is a good choice when the backtest edge is weak or the sample is small.",
    "Answer with one JSON object and nothing else:",
    `{"decision":"call"|"skip","candidate":"<candidate key, only for call>","size_bps":<integer 1-${p.maxSizeBps}, only for call>,"reason":"<one sentence, max ${MAX_REASON_CHARS} characters>"}`,
  ].join("\n");
  const user = JSON.stringify(
    {
      market: p.snapshot,
      candidates: p.candidates.map((c) => ({
        key: c.key,
        setup: c.setupDescription,
        direction: c.direction === 0 ? "long" : "short",
        horizonUtc: new Date(c.horizon * 1000).toISOString(),
        inputs: c.basis,
        backtest90d: c.backtest.metrics,
      })),
    },
    null,
    1,
  );
  return { system, user };
}

const ALLOWED_KEYS = new Set(["decision", "candidate", "size_bps", "reason"]);

/** Strict parse. Returns an error string instead of guessing. */
export function parseDecision(text: string, candidates: Candidate[], maxSizeBps: number): Decision | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim());
  } catch {
    return { error: "not JSON" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "not a JSON object" };
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!ALLOWED_KEYS.has(k)) return { error: `unexpected field "${k}"` };
  if (typeof o.reason !== "string" || !o.reason.trim()) return { error: "missing reason" };
  const reason = o.reason.trim();
  if (reason.length > MAX_REASON_CHARS) return { error: "reason too long" };
  if (o.decision === "skip") return { decision: "skip", reason };
  if (o.decision !== "call") return { error: "decision must be call or skip" };
  if (typeof o.candidate !== "string" || !candidates.some((c) => c.key === o.candidate)) {
    return { error: "candidate is not one of the offered keys" };
  }
  if (typeof o.size_bps !== "number" || !Number.isInteger(o.size_bps) || o.size_bps < 1 || o.size_bps > maxSizeBps) {
    return { error: `size_bps must be an integer 1-${maxSizeBps}` };
  }
  return { decision: "call", candidate: o.candidate, sizeBps: o.size_bps, reason };
}
