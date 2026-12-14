export const usd = (units: bigint | number) => `$${(Number(units) / 1e8).toFixed(2)}`;
export const pct = (bps: number | bigint | null, digits = 2) =>
  bps === null ? "—" : `${Number(bps) > 0 ? "+" : ""}${(Number(bps) / 100).toFixed(digits)}%`;
export const short = (s: string, n = 4) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
export const when = (unix: bigint | number) =>
  new Date(Number(unix) * 1000).toLocaleString("en-US", {
    timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit", hour12: true,
  }) + " ET";
export const whenFull = (unix: bigint | number) =>
  new Date(Number(unix) * 1000).toLocaleString("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true,
  }) + " ET";
export const tone = (bps: number | bigint | null) =>
  bps === null || Number(bps) === 0 ? "text-[var(--muted)]" : Number(bps) > 0 ? "text-[var(--long)]" : "text-[var(--short)]";
export const ago = (unix: bigint | number, now = Math.floor(Date.now() / 1000)) => {
  const d = now - Number(unix);
  if (d < 90) return `${Math.max(d, 0)}s ago`;
  if (d < 5400) return `${Math.round(d / 60)}m ago`;
  if (d < 129600) return `${Math.round(d / 3600)}h ago`;
  return `${Math.round(d / 86400)}d ago`;
};
