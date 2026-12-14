export const usd = (units: bigint | number) => `$${(Number(units) / 1e8).toFixed(2)}`;
export const pct = (bps: number | bigint | null, digits = 2) =>
  bps === null ? "—" : `${Number(bps) >= 0 ? "+" : ""}${(Number(bps) / 100).toFixed(digits)}%`;
export const short = (s: string, n = 4) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
export const when = (unix: bigint | number) =>
  new Date(Number(unix) * 1000).toLocaleString("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  }) + " ET";
export const tone = (bps: number | bigint | null) =>
  bps === null || Number(bps) === 0 ? "text-zinc-300" : Number(bps) > 0 ? "text-emerald-400" : "text-rose-400";
