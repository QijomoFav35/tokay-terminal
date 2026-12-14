"use client";

import { Check, X } from "lucide-react";

export interface SuccessReceiptProps {
  title: string;
  amountLabel: string;
  assetLabel: string;
  verifiedFact: string;
  onDismiss: () => void;
}

export function Success({
  title,
  amountLabel,
  assetLabel,
  verifiedFact,
  onDismiss,
}: SuccessReceiptProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-[#262B35] bg-[#111317] p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green-500/15 text-green-400">
            <Check className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">{title}</h3>
            <p className="text-xs text-zinc-400">Settled on Solana</p>
          </div>
        </div>
        <button
          onClick={onDismiss}
          aria-label="Dismiss receipt"
          className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded-md text-zinc-400 hover:bg-white/5 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-3.5">
        <div>
          <div className="text-[11px] text-zinc-500">Sent</div>
          <div className="mt-0.5 truncate font-mono text-sm font-medium tabular-nums text-white">
            {amountLabel}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-zinc-500">Received</div>
          <div className="mt-0.5 truncate font-mono text-sm font-medium tabular-nums text-green-400">
            {assetLabel}
          </div>
        </div>
      </div>

      <p className="mt-3 text-xs text-zinc-400">{verifiedFact}</p>
    </div>
  );
}
