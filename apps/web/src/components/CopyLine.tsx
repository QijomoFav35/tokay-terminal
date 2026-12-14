"use client";
import { useState } from "react";

export function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex min-w-0 max-w-full items-stretch overflow-hidden rounded-xl border-[1.5px] border-[var(--ink)] bg-[#fffdf8]">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap px-4 py-3 font-mono text-sm">{text}</code>
      <button
        className="shrink-0 border-l-[1.5px] border-[var(--ink)] bg-[var(--ink)] px-4 text-sm font-semibold text-[var(--paper)]"
        onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}
      >
        {done ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
