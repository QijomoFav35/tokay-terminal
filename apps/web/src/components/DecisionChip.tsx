import { directionOf, eligibilityAt, type Research } from "@tokay/research";

type R = Pick<Research, "decision" | "auditor" | "setup" | "as_of_unix">;

const DIR_STYLE = { long: "text-[var(--long)]", short: "text-[var(--short)]", none: "text-[var(--muted)]" } as const;
const STATE_STYLE = {
  ready: "bg-[var(--long)] text-white",
  wait: "border-[1.5px] border-[#8a5200] text-[#8a5200]",
  skip: "border-[1.5px] border-[var(--line)] text-[var(--muted)]",
  unavailable: "border-[1.5px] border-dashed border-[var(--line)] text-[var(--muted)]",
} as const;
export const STATE_LABEL = { ready: "READY", wait: "WAIT", skip: "SKIP", unavailable: "UNAVAILABLE" } as const;

/**
 * Direction and shared readiness, shown together but never merged: a short can
 * be WAIT, a long can be SKIP. The text carries the meaning; colour only helps.
 */
export function DecisionChip({ r, big = false }: { r: R; big?: boolean }) {
  const dir = directionOf(r);
  const { state } = eligibilityAt(r, Math.floor(Date.now() / 1000));
  const size = big ? "px-3 py-1.5 text-base" : "px-2 py-0.5 text-[11px]";
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono font-bold tracking-wide">
      {dir !== "none" && <span className={`${big ? "text-base" : "text-[11px]"} ${DIR_STYLE[dir]}`}>{dir.toUpperCase()}</span>}
      <span className={`rounded-md ${size} ${STATE_STYLE[state]}`}>{STATE_LABEL[state]}</span>
    </span>
  );
}
