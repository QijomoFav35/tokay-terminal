import { NextResponse } from "next/server";
import { UserError } from "@/lib/options-server";

/** Runs a handler and turns errors into JSON: user mistakes as 400, anything else as 503 without internals. */
export async function respond(f: () => Promise<unknown>) {
  try {
    return NextResponse.json(await f(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error("[options] request failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Temporarily unavailable. Try again in a minute." }, { status: 503 });
  }
}
