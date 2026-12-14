const STYLE: Record<string, string> = {
  long: "bg-[var(--long)] text-white",
  short: "bg-[var(--short)] text-white",
  conditional_long: "border-[1.5px] border-[var(--long)] text-[var(--long)]",
  conditional_short: "border-[1.5px] border-[var(--short)] text-[var(--short)]",
  no_trade: "border-[1.5px] border-[var(--line)] text-[var(--muted)]",
  unavailable: "border-[1.5px] border-dashed border-[var(--line)] text-[var(--muted)]",
};
const LABEL: Record<string, string> = {
  long: "LONG", short: "SHORT", conditional_long: "LONG IF CONFIRMED", conditional_short: "SHORT IF CONFIRMED", no_trade: "NO TRADE", unavailable: "UNAVAILABLE",
};

export function DecisionChip({ d, big = false }: { d: string; big?: boolean }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-md font-mono font-bold tracking-wide ${big ? "px-3 py-1.5 text-base" : "px-2 py-0.5 text-[11px]"} ${STYLE[d] ?? ""}`}>
      {LABEL[d] ?? d}
    </span>
  );
}
