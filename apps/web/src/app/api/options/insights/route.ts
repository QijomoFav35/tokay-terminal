import { insights } from "@/lib/insights";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** On-chain insight cards for every listed stock (10-minute cache). */
export async function GET() {
  return respond(() => insights());
}
