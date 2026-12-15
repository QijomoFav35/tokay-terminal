import { faucet, UserError } from "@/lib/options-server";
import { respond } from "../respond";

export const dynamic = "force-dynamic";

/** 1,000 test USDC (and a little devnet SOL if the wallet has none), once a day per wallet. POST { wallet } */
export async function POST(req: Request) {
  return respond(async () => {
    const b = (await req.json().catch(() => null)) as { wallet?: string } | null;
    if (!b?.wallet) throw new UserError("Send { wallet }.");
    return faucet(b.wallet);
  });
}
