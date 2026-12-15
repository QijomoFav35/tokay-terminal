import { createAgent, leaderboard } from "@/lib/agents-server";
import { UserError } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** Every agent, house and visitor-made, with results read from chain. */
export async function GET() {
  return respond(() => leaderboard());
}

/** Create an agent. POST { name, rules: { symbols, direction, expiry, strikeSteps, size, perDay } } */
export async function POST(req: Request) {
  return respond(async () => {
    const b = (await req.json().catch(() => null)) as { name?: string; rules?: Record<string, unknown> } | null;
    if (!b) throw new UserError("Send a JSON body.");
    const visitor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    return createAgent(b as never, visitor);
  });
}
