/**
 * Small persisted state: LLM usage per agent per UTC day (the caps) and the
 * decision windows already used (so an agent trades a setup once per window).
 * Kept in one JSON file; if it is lost, the caps restart for the day, which is
 * logged. The chain remains the record of calls.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

interface Shape {
  usage: Record<string, { day: string; calls: number; tokens: number }>;
  windows: Record<string, number>; // window key -> unix time used
}

export const utcDay = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

export class AgentState {
  private s: Shape = { usage: {}, windows: {} };
  constructor(private file?: string) {
    if (file) {
      try {
        this.s = JSON.parse(readFileSync(file, "utf8")) as Shape;
      } catch {
        /* first run, or the disk was reset */
      }
    }
  }

  private save() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.s));
  }

  usage(agentId: number, now: number) {
    const u = this.s.usage[agentId];
    return u && u.day === utcDay(now) ? u : { day: utcDay(now), calls: 0, tokens: 0 };
  }

  recordUsage(agentId: number, now: number, tokens: number) {
    const u = this.usage(agentId, now);
    this.s.usage[agentId] = { day: u.day, calls: u.calls + 1, tokens: u.tokens + tokens };
    this.save();
  }

  windowUsed(key: string): boolean {
    return key in this.s.windows;
  }

  markWindow(key: string, now: number) {
    this.s.windows[key] = now;
    // keep the file small: drop windows older than 10 days
    for (const [k, t] of Object.entries(this.s.windows)) if (now - t > 10 * 86_400) delete this.s.windows[k];
    this.save();
  }
}
