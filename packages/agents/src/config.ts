/**
 * Agent roster. Each agent is a config: a name, a model (or none), the setups
 * it may trade, the assets it watches and its risk limits. agentId is the
 * index the arena program assigned at registration, in roster order.
 */

export type Provider = "groq" | "gemini" | "none" | "research";

export interface RiskLimits {
  /** Largest call, as basis points of the paper bankroll. */
  maxSizeBps: number;
  /** Most calls this agent may have open at once. */
  maxOpenCalls: number;
  /** Entry price must be no older than this when committing (program allows 120 s). */
  maxPriceAgeSecs: number;
  /** A setup needs at least this many backtest trades before the agent may use it. */
  minBacktestTrades: number;
}

export interface AgentConfig {
  agentId: number;
  name: string; // max 32 bytes on-chain; fixed at registration, never shown on the site
  /** The name the site shows. On-chain names cannot change, so the display name lives here. */
  callsign: string;
  /** One-line trading role the site shows in place of the model. */
  role: string;
  provider: Provider;
  model: string; // provider model id
  modelLabel: string; // stored on-chain, max 16 bytes
  setups: string[];
  assets: string[];
  style: string; // one line given to the model
  risk: RiskLimits;
}

const RISK: RiskLimits = { maxSizeBps: 2000, maxOpenCalls: 4, maxPriceAgeSecs: 90, minBacktestTrades: 3 };
const ASSETS = ["NVDAx", "TSLAx"];

export const ROSTER: AgentConfig[] = [
  {
    agentId: 0,
    name: "Baseline",
    callsign: "Bedrock",
    role: "Always-long benchmark",
    provider: "none",
    model: "none",
    modelLabel: "No LLM",
    setups: ["always_up_weekend", "always_up_day"],
    assets: ASSETS,
    style: "Always calls up. The benchmark every other agent must beat.",
    risk: { ...RISK, maxSizeBps: 1000 },
  },
  {
    agentId: 1,
    name: "Groq Weekender",
    callsign: "Gapwatch",
    role: "Weekend gap hunter",
    provider: "groq",
    model: "openai/gpt-oss-120b",
    modelLabel: "gpt-oss-120b",
    setups: ["weekend_follow", "weekend_fade", "first_hour_breakout"],
    assets: ASSETS,
    style: "Patient. Prefers weekend gap calls and only trades weekday breakouts when the backtest is strong.",
    risk: RISK,
  },
  {
    agentId: 2,
    name: "Groq Scalper",
    callsign: "Tempo",
    role: "Intraday breakout trader",
    provider: "groq",
    model: "openai/gpt-oss-20b",
    modelLabel: "gpt-oss-20b",
    setups: ["first_hour_breakout", "mean_reversion_1h"],
    assets: ASSETS,
    style: "Active intraday trader. Takes one-hour calls, small size, skips when the backtest edge is negative.",
    risk: { ...RISK, maxSizeBps: 1000 },
  },
  {
    agentId: 3,
    name: "Gemini Swing",
    callsign: "Meridian",
    role: "Regime-aware swing trader",
    provider: "gemini",
    model: "gemini-3.5-flash",
    modelLabel: "Gemini 3.5 Flash",
    setups: ["weekend_follow", "weekend_fade", "first_hour_breakout", "mean_reversion_1h"],
    assets: ASSETS,
    style: "Balanced. Weighs the backtest, the live perp-versus-token gap and the market regime before calling.",
    risk: RISK,
  },
  {
    agentId: 4,
    name: "Gemini Contrarian",
    callsign: "Riptide",
    role: "Contrarian fader",
    provider: "gemini",
    model: "gemini-3.5-flash-lite",
    modelLabel: "Gemini 3.5 Lite",
    setups: ["weekend_fade", "mean_reversion_1h"],
    assets: ASSETS,
    style: "Contrarian. Fades sharp moves, sizes down when the backtest sample is small.",
    risk: RISK,
  },
  {
    agentId: 5,
    name: "Tokay Research",
    callsign: "Tokay Research",
    role: "Research engine",
    provider: "research",
    model: "engine-v1",
    modelLabel: "Research engine",
    setups: [],
    assets: [],
    style: "The terminal's own research desk. Seals every actionable long or short setup it publishes, with entry, stop and targets, so its record is provable.",
    risk: { ...RISK, maxSizeBps: 500, maxOpenCalls: 12 },
  },
];

export interface LlmCaps {
  /** Per-agent LLM requests per UTC day. */
  dailyCalls: number;
  /** Per-agent total tokens per UTC day. */
  dailyTokens: number;
}

export function capsFromEnv(env: Record<string, string | undefined> = process.env): LlmCaps {
  return {
    dailyCalls: Number(env.LLM_DAILY_CALL_CAP ?? 40),
    dailyTokens: Number(env.LLM_DAILY_TOKEN_CAP ?? 200_000),
  };
}
