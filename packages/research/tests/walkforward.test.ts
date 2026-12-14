import { test } from "node:test";
import assert from "node:assert/strict";
import { evidenceAt, netR, playSetup, summarize, type ReplayTrade } from "../src/walkforward.js";
import { MARKETS } from "../src/universe.js";

const H = 3600;
const c = (t: number, o: number, h: number, l: number, cl: number) => ({ t, o, h, l, c: cl });
const setup = (over: Partial<Parameters<typeof playSetup>[2]> = {}) => ({
  entry_low: 99, entry_high: 101, trigger: "", stop_loss: 95, targets: [{ price: 110, basis: "", netRR: 2 }],
  invalidation: "", expires_at: "", expires_unix: 100 * H, ...over,
});

test("evidenceAt never includes a candle that closed after the decision time", () => {
  const hourly = Array.from({ length: 50 }, (_, i) => c((i + 1) * H, 100, 101, 99, 100 + i));
  const ev = evidenceAt(MARKETS[0], [], hourly, 20 * H + 1800)!;
  assert.equal(ev.hourly.data.at(-1)!.t, 20 * H);
  assert.equal(ev.quote.data.usd, 119);
  assert.ok(ev.hourly.data.every((x) => x.t <= 20 * H + 1800));
});

test("netR subtracts the round-trip cost in R units", () => {
  // long 100 -> 110, stop 95: gross 2R, cost 0.2% of 100 = 0.2 = 0.04R
  assert.ok(Math.abs(netR(1, 100, 110, 95, 0.2) - 1.96) < 1e-12);
  assert.ok(Math.abs(netR(-1, 100, 90, 105, 0) - 2) < 1e-12);
});

test("immediate long hits target", () => {
  const p = playSetup("long", false, setup(), 100, 0, [c(H, 100, 104, 99, 103), c(2 * H, 103, 111, 102, 110)], 0);
  assert.equal(p.outcome, "target");
  assert.equal(p.exit, 110);
  assert.equal(p.r, 2);
});

test("an hour touching both stop and target counts as the stop", () => {
  const p = playSetup("long", false, setup(), 100, 0, [c(H, 100, 112, 94, 100)], 0);
  assert.equal(p.outcome, "stop");
  assert.equal(p.r, -1);
});

test("a stop gapped through exits at the open, worse than the stop", () => {
  const p = playSetup("long", false, setup(), 100, 0, [c(H, 100, 101, 99, 100), c(2 * H, 90, 92, 89, 91)], 0);
  assert.equal(p.outcome, "stop");
  assert.equal(p.exit, 90);
  assert.equal(p.r, -2);
});

test("conditional fills only when price trades into the band, at the band edge", () => {
  const s = setup({ entry_low: 96, entry_high: 98, stop_loss: 93 });
  const p = playSetup("long", true, s, 105, 0, [c(H, 105, 106, 100, 101), c(2 * H, 101, 101, 97, 99), c(3 * H, 99, 111, 98, 110)], 0);
  assert.equal(p.entry, 98);
  assert.equal(p.filledAt, 2 * H);
  assert.equal(p.outcome, "target");
});

test("the fill hour can stop out but never books the target", () => {
  const s = setup({ entry_low: 96, entry_high: 98, stop_loss: 93 });
  const p = playSetup("long", true, s, 105, 0, [c(H, 105, 111, 97, 110), c(2 * H, 110, 112, 109, 111)], 0);
  assert.equal(p.filledAt, H);
  assert.equal(p.outcome, "target");
  assert.equal(p.exitedAt, 2 * H);
});

test("unfilled conditional and time exit at expiry", () => {
  const s = setup({ entry_low: 90, entry_high: 91, expires_unix: 3 * H });
  assert.equal(playSetup("long", true, s, 100, 0, [c(H, 100, 101, 99, 100), c(4 * H, 80, 80, 80, 80)], 0).outcome, "unfilled");
  const t = playSetup("short", false, setup({ entry_low: 99, entry_high: 101, stop_loss: 105, targets: [{ price: 90, basis: "", netRR: 2 }], expires_unix: 2 * H }), 100, 0, [c(H, 100, 101, 98, 98), c(2 * H, 98, 99, 97, 97.5), c(3 * H, 50, 50, 50, 50)], 0);
  assert.equal(t.outcome, "time");
  assert.equal(t.exit, 97.5);
  assert.equal(t.r, 0.5);
});

test("summarize: win rate, drawdown and streak in exit order", () => {
  const mk = (r: number, x: number) => ({ r, exitedAt: x, outcome: r > 0 ? "target" : "stop" }) as ReplayTrade;
  const s = summarize([mk(2, 1), mk(-1, 2), mk(-1, 3), mk(2, 4), mk(-1, 5)]);
  assert.equal(s.trades, 5);
  assert.equal(s.winRate, 0.4);
  assert.equal(s.totalR, 1);
  assert.equal(s.maxDrawdownR, 2);
  assert.equal(s.worstStreak, 2);
  assert.ok(s.avgRCI95 && s.avgRCI95[0] <= 0.2 && s.avgRCI95[1] >= 0.2);
});
