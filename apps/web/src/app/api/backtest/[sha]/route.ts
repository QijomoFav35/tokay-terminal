import { NextResponse } from "next/server";
import { fetchHourlySeries, runBacktest, SETUPS, sha256Hex } from "@tokay/backtest";
import { runtime } from "@/lib/arena";

export const dynamic = "force-dynamic";

/**
 * GET /api/backtest/<sha256>: the stored canonical JSON whose SHA-256 is <sha256>.
 * If it is not stored and setup, asset, from and to are given (they are in the
 * call's memo), the backtest is rerun from CoinGecko and the hashes compared.
 */
export async function GET(req: Request, { params }: { params: Promise<{ sha: string }> }) {
  const { sha } = await params;
  if (!/^[0-9a-f]{64}$/.test(sha)) return NextResponse.json({ error: "bad hash" }, { status: 400 });
  const stored = await runtime()?.store.get(sha);
  if (stored) {
    return new NextResponse(stored, { headers: { "content-type": "application/json", "x-sha256": sha256Hex(stored) } });
  }
  const q = new URL(req.url).searchParams;
  const setup = q.get("setup") ?? "";
  const asset = q.get("asset") ?? "";
  const from = Number(q.get("from"));
  const to = Number(q.get("to"));
  if (!SETUPS[setup] || !asset || !from || !to || to <= from) {
    return NextResponse.json({ error: "not stored on this server; pass setup, asset, from and to from the call memo to rerun it" }, { status: 404 });
  }
  const days = Math.round((to - from) / 86_400);
  const series = await fetchHourlySeries({ asset, to, days, apiKey: process.env.COINGECKO_PRO_API_KEY ?? "" });
  const b = runBacktest(SETUPS[setup](), series);
  return NextResponse.json({
    requested: sha,
    rerunSha256: b.sha256,
    matches: b.sha256 === sha,
    note: b.sha256 === sha
      ? "The rerun from CoinGecko reproduces the hash committed on-chain."
      : "Hashes differ: CoinGecko's history for this range has changed since the call, or the request differs.",
    result: b.result,
  });
}
