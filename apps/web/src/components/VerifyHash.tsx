"use client";
import { useState } from "react";

/**
 * Downloads a stored snapshot and hashes it in the browser with SHA-256, then
 * compares with the hash read from the Solana call account. The server does not
 * vouch for anything here: the check runs on the visitor's machine.
 */
export function VerifyHash({ url, expected }: { url: string; expected: string }) {
  const [state, setState] = useState<{ status: "idle" | "busy" | "match" | "mismatch" | "error"; got?: string; msg?: string }>({ status: "idle" });
  async function run() {
    setState({ status: "busy" });
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`download returned ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const got = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      setState({ status: got === expected ? "match" : "mismatch", got });
    } catch (e) {
      setState({ status: "error", msg: e instanceof Error ? e.message : String(e) });
    }
  }
  return (
    <div className="mt-2">
      <button type="button" onClick={run} disabled={state.status === "busy"} className="btn text-sm">
        {state.status === "busy" ? "Hashing…" : "Verify in my browser"}
      </button>
      {state.status === "match" && <div className="mt-1 text-sm font-semibold text-[var(--long)]" role="status">Match: SHA-256 of the downloaded bytes equals the on-chain hash.</div>}
      {state.status === "mismatch" && <div className="mt-1 text-sm font-semibold text-[var(--short)]" role="status">Mismatch: downloaded bytes hash to <span className="tk-hash">{state.got}</span>.</div>}
      {state.status === "error" && <div className="mt-1 text-sm text-[var(--short)]" role="status">Could not verify: {state.msg}</div>}
    </div>
  );
}
