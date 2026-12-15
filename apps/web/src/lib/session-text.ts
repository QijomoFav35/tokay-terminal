import { usSession } from "./categories";

const ET = (t: number) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
const STATE: Record<string, string> = { open: "US market open", "pre-market": "US market in pre-market", "after-hours": "US market after hours", overnight: "US market closed overnight", weekend: "US market closed for the weekend" };

export function sessionLine(now: number) {
  const s = usSession(now);
  return { open: s.state === "open", text: `${STATE[s.state]}${s.next ? ` · regular session opens ${ET(s.next)} ET` : ""}` };
}
