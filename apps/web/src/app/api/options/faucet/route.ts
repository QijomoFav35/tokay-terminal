import { faucet, UserError } from "@/lib/options-server";
import { respond } from "../respond";
import { allow, clientIp } from "@/lib/guard";

export const dynamic = "force-dynamic";

/** 1,000 test USDC (and a little devnet SOL if the wallet has none), once a day per wallet. POST { wallet } */
export async function POST(req: Request) {
  return respond(async () => {
    const b = (await req.json().catch(() => null)) as { wallet?: string } | null;
    if (!b?.wallet) throw new UserError("Send { wallet }.");
    if (!allow(`faucet:${clientIp(req)}`, 3, 86_400)) throw new UserError("This network has claimed test USDC 3 times today. Try again tomorrow.");
    return faucet(b.wallet);
  });
}
