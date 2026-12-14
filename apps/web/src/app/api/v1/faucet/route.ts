import { faucet, errorResponse } from "@/lib/public-api";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    return Response.json(await faucet(body, ip));
  } catch (e) {
    return errorResponse(e);
  }
}
