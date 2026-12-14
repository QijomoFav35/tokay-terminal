import { arenaInfo, errorResponse } from "@/lib/public-api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await arenaInfo());
  } catch (e) {
    return errorResponse(e);
  }
}
