import Link from "next/link";
import { getBuilderCode, listRecentExecutions } from "@/lib/builder-store";

export const dynamic = "force-dynamic";

export default async function AgentProfilePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const builder = await getBuilderCode(code);
  const allExecs = await listRecentExecutions();
  const mine = allExecs.filter((e) => e.builderCode === builder.code);

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#F0F3F8]">
      <header className="border-b border-[#1A1F2B] bg-[#0B0D12]">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            className="text-sm font-semibold tracking-tight text-white hover:text-[#4C9AFF]"
          >
            ← Back to AgentRail Floor
          </Link>
          <span className="font-mono text-xs text-zinc-500">
            Data by CoinGecko API
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 space-y-6">
        <div className="rounded-2xl border border-[#1C2230] bg-[#10131B] p-6 sm:p-8">
          <div className="text-xs font-semibold text-[#4C9AFF]">
            Verified Solana Builder / Agent Profile
          </div>
          <h1 className="mt-2 font-mono text-3xl font-semibold text-white">
            {builder.code}
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            {builder.displayName} · Fee vault{" "}
            <span className="font-mono text-zinc-300">
              {builder.feeWallet.slice(0, 6)}...{builder.feeWallet.slice(-4)}
            </span>
          </p>

          <div className="mt-6 grid grid-cols-2 gap-4 border-t border-[#1A202D] pt-6 sm:grid-cols-4">
            <div>
              <div className="text-xs text-zinc-500">Routed trades</div>
              <div className="mt-1 font-mono text-xl font-semibold text-white">
                {builder.tradesRouted}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500">Routed volume</div>
              <div className="mt-1 font-mono text-xl font-semibold text-white">
                ${builder.volumeUsd.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500">Builder fee split</div>
              <div className="mt-1 font-mono text-xl font-semibold text-white">
                {builder.builderFeeBps} bps
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500">Builder fees earned</div>
              <div className="mt-1 font-mono text-xl font-semibold text-green-400">
                ${builder.builderFeesEarnedUsd.toFixed(4)}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#1C2230] bg-[#10131B] p-6">
          <h2 className="text-base font-semibold text-white">
            Recent verified Solana executions
          </h2>
          <div className="mt-4 space-y-2.5">
            {mine.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No verified executions routed with {builder.code} yet.
              </p>
            ) : (
              mine.slice(0, 12).map((ex) => (
                <div
                  key={ex.executionId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2534] bg-[#0B0E14] px-4 py-3 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="rounded bg-green-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-green-400">
                      {ex.mode === "mainnet_live" ? "LIVE" : "SIM PASS"}
                    </span>
                    <span className="font-semibold text-white">
                      ${ex.notionalUsd} → {ex.symbol}
                    </span>
                  </div>
                  <span className="font-mono text-green-400">
                    +${ex.builderFeeUsd.toFixed(4)} builder fee
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
