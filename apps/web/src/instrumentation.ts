/** Starts automatic settlement and the option-trading agents when the Node.js server boots (not during build). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DISABLE_SCHEDULER !== "1") {
    const { startSettler } = await import("./lib/options-server");
    startSettler();
    const { startAgents } = await import("./lib/agents-server");
    startAgents();
    const { startInsights } = await import("./lib/insights");
    startInsights();
    const { ensureTokenMetadata } = await import("./lib/token-metadata");
    ensureTokenMetadata().catch((e) => console.error("[token] metadata", e instanceof Error ? e.message : e));
  }
}
