import { buildRegister, errorResponse } from "@/lib/public-api";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return Response.json(await buildRegister(body));
  } catch (e) {
    return errorResponse(e);
  }
}
