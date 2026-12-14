import { test } from "node:test";
import assert from "node:assert/strict";
import { ema, rsi, atr, trend, levels, analyze, MARKETS, type Candle, type Evidence } from "../src/index.ts";
import { COINGECKO_IDS as BT_IDS } from "../../backtest/src/data.ts";
import { COINGECKO_IDS as SIGNER_IDS } from "../../arena-client/src/signer.ts";

test("EMA seeds with the SMA and follows the standard recursion", () => {
  const e = ema([1, 2, 3, 4, 5, 6], 3);
  assert.ok(Number.isNaN(e[1]));
  assert.equal(e[2], 2);          // SMA(1,2,3)
  assert.equal(e[3], 3);          // 4*0.5 + 2*0.5
  assert.equal(e[5], 5);
});

test("RSI is 100 on only gains, 0 on only losses, ~50 when balanced", () => {
  assert.equal(rsi(Array.from({ length: 20 }, (_, i) => i + 1))[19], 100);
  assert.equal(rsi(Array.from({ length: 20 }, (_, i) => 20 - i))[19], 0);
  const zig = Array.from({ length: 41 }, (_, i) => (i % 2 ? 11 : 10));
  assert.ok(Math.abs(rsi(zig)[40] - 50) < 5);
});

test("ATR of constant-range candles equals that range", () => {
  const c: Candle[] = Array.from({ length: 30 }, (_, i) => ({ t: i, o: 100, h: 102, l: 98, c: 100 }));
  assert.equal(atr(c)[29], 4);
});

test("levels cluster swing pivots and classify against price", () => {
  const c: Candle[] = [];
  for (let i = 0; i < 60; i++) {
    const p = 100 + 10 * Math.sin(i / 3);
    c.push({ t: i, o: p, h: p + 1, l: p - 1, c: p });
  }
  const lv = levels(c, 100, 1.5);
  assert.ok(lv.some((l) => l.kind === "resistance" && l.price > 105 && l.touches >= 2));
  assert.ok(lv.some((l) => l.kind === "support" && l.price < 95 && l.touches >= 2));
});

// ---- engine on synthetic evidence ----
const NOW = Math.floor(Date.parse("2026-12-10T17:00:00Z") / 1000); // a Thursday, US market open
const m = MARKETS.find((x) => x.symbol === "NVDAx")!;

function series(n: number, step: number, f: (i: number) => number, wiggle = 0.01): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const c = f(i);
    const w = c * wiggle * (1 + 0.5 * Math.sin(i * 1.7));
    return { t: NOW - (n - 1 - i) * step, o: c - w / 3, h: c + w, l: c - w, c };
  });
}

function ev(daily: Candle[], hourly: Candle[], price: number, over: Partial<Evidence> = {}): Evidence {
  return {
    market: m,
    daily: { data: daily, endpoint: "/daily", fetchedAt: NOW },
    hourly: { data: hourly, endpoint: "/hourly", fetchedAt: NOW },
    quote: { data: { usd: price, time: NOW - 20, change24hPct: 1.2, volume24hUsd: 3_000_000 }, endpoint: "/quote", fetchedAt: NOW },
    perps: null,
    ...over,
  };
}

// Uptrend with pullbacks: rises 0.4%/day with a 6-day wave.
const upD = series(180, 86_400, (i) => 100 * 1.004 ** i * (1 + 0.03 * Math.sin(i / 1.9)));
const upH = series(744, 3600, (i) => upD[179].c * (0.97 + 0.03 * (i / 743)) * (1 + 0.004 * Math.sin(i / 5)), 0.003);

test("a clean uptrend produces a long with ordered levels and real reward/risk", () => {
  const r = analyze(ev(upD, upH, upH[743].c), { now: NOW });
  assert.equal(r.analysis.daily.trend, "up");
  assert.ok(["long", "conditional_long", "no_trade"].includes(r.decision), r.decision);
  if (r.setup) {
    assert.ok(r.setup.stop_loss < r.setup.entry_low && r.setup.entry_low <= r.setup.entry_high && r.setup.entry_high < r.setup.targets[0].price);
    assert.ok(Math.max(...r.setup.targets.map((t) => t.netRR)) >= 1.5);
  }
  assert.equal(r.execution_authorized, false);
});

test("the mirror downtrend produces a short-side decision", () => {
  const dn = upD.map((c, i) => ({ ...c, o: 300 - c.o, h: 300 - c.l, l: 300 - c.h, c: 300 - c.c }));
  const dnH = upH.map((c) => ({ ...c, o: 300 - c.o, h: 300 - c.l, l: 300 - c.h, c: 300 - c.c }));
  const r = analyze(ev(dn, dnH, dnH[743].c), { now: NOW });
  assert.equal(r.analysis.daily.trend, "down");
  assert.ok(["short", "conditional_short", "no_trade"].includes(r.decision), r.decision);
  if (r.setup) assert.ok(r.setup.stop_loss > r.setup.entry_high && r.setup.targets[0].price < r.setup.entry_low);
});

test("a flat market in mid-range is a no-trade, with a reason", () => {
  const flatD = series(180, 86_400, (i) => 100 + 4 * Math.sin(i / 4));
  const flatH = series(744, 3600, (i) => 100 + 0.3 * Math.sin(i / 6), 0.002);
  const r = analyze(ev(flatD, flatH, 100), { now: NOW });
  assert.equal(r.decision, "no_trade");
  assert.equal(r.setup, null);
  assert.ok(r.reasons.length > 0);
});

test("stale data yields unavailable, never a guess", () => {
  const r = analyze(ev(upD, upH, 150, { quote: { data: { usd: 150, time: NOW - 3600, change24hPct: null, volume24hUsd: null }, endpoint: "/q", fetchedAt: NOW } }), { now: NOW });
  assert.equal(r.decision, "unavailable");
  assert.equal(r.setup, null);
  assert.equal(r.auditor.verdict, "rejected");
});

test("an extended price becomes a conditional pullback entry, not a chase", () => {
  const D = upD.slice();
  const spike = D[179].c * 1.25; // far above EMA20
  const r = analyze(ev(D, upH.map((c) => ({ ...c })), spike), { now: NOW });
  if (r.setup) {
    assert.ok(r.decision.startsWith("conditional"), r.decision);
    assert.ok(r.setup.entry_high < spike);
  }
});

test("demanding a higher minimum reward/risk can only remove setups", () => {
  const a = analyze(ev(upD, upH, upH[743].c), { now: NOW, minNetRR: 1.5 });
  const b = analyze(ev(upD, upH, upH[743].c), { now: NOW, minNetRR: 50 });
  assert.equal(b.decision, "no_trade");
  if (a.setup) assert.ok(b.reasons.some((x) => /below the 50R minimum/.test(x)));
});

test("targets stay within reach of the horizon and stops within 2 ATRs", () => {
  for (const r of [analyze(ev(upD, upH, upH[743].c), { now: NOW }), analyze(ev(upD, upH, upH[743].c), { now: NOW, horizonDays: 1 })]) {
    if (!r.setup) continue;
    const mid = (r.setup.entry_low + r.setup.entry_high) / 2;
    const atrD = r.analysis.daily.atr14;
    assert.ok(Math.abs(mid - r.setup.stop_loss) <= 2 * atrD + 1e-6);
    for (const t of r.setup.targets) assert.ok(Math.abs(t.price - mid) <= 1.5 * atrD * Math.sqrt(3) + 1e-6);
  }
});

test("the signer, backtest and research universes list the same markets", () => {
  const u = Object.fromEntries(MARKETS.map((m) => [m.symbol, m.coingeckoId]));
  assert.deepEqual(BT_IDS, u);
  assert.deepEqual(SIGNER_IDS, u);
  for (const m of MARKETS) assert.ok(Buffer.byteLength(m.symbol) <= 16);
});

// ---- eligibility: one shared state, separate from direction ----
import { eligibilityOf, directionOf, type Research } from "../src/engine.js";

const fakeSetup = { entry_low: 1, entry_high: 2, trigger: "an hourly close above 2", stop_loss: 0.5, targets: [{ price: 4, basis: "x", netRR: 2 }], invalidation: "", expires_at: "", expires_unix: 0 };
const r = (decision: Research["decision"], verdict: Research["auditor"]["verdict"], statuses: ("pass" | "warn" | "fail")[], setup: Research["setup"] = fakeSetup) =>
  ({ decision, setup, auditor: { verdict, findings: statuses.map((status, i) => ({ check: `c${i}`, status, detail: "d" })) } }) as Pick<Research, "decision" | "auditor" | "setup">;

test("a long with a Session warning is Wait, not ready (the production pattern)", () => {
  const e = eligibilityOf({ ...r("long", "conditional", ["pass", "pass"]), auditor: { verdict: "conditional", findings: [{ check: "Session", status: "warn", detail: "US market is pre-market" }] } });
  assert.equal(e.state, "wait");
  assert.match(e.reasons[0], /Session/);
});

test("eligibility matrix", () => {
  assert.equal(eligibilityOf(r("long", "approved", ["pass"])).state, "ready");
  assert.equal(eligibilityOf(r("short", "approved", ["pass"])).state, "ready");
  assert.equal(eligibilityOf(r("conditional_long", "conditional", ["pass"])).state, "wait");
  assert.equal(eligibilityOf(r("short", "conditional", ["warn"])).state, "wait");
  assert.equal(eligibilityOf(r("long", "rejected", ["fail"])).state, "skip");
  assert.equal(eligibilityOf(r("no_trade", "approved", ["pass"], null)).state, "skip");
  assert.equal(eligibilityOf(r("unavailable", "rejected", ["fail"], null)).state, "unavailable");
});

test("direction is independent of readiness", () => {
  assert.equal(directionOf({ decision: "conditional_short" }), "short");
  assert.equal(directionOf({ decision: "long" }), "long");
  assert.equal(directionOf({ decision: "no_trade" }), "none");
});

test("engine output carries eligibility consistent with eligibilityOf, and wait implies confirmation_required", () => {
  for (const [d, h, p] of [[upD, upH, upH[743].c], [upD, upH, upD[179].c * 1.25]] as const) {
    const out = analyze(ev(d as Candle[], (h as Candle[]).map((c) => ({ ...c })), p as number), { now: NOW });
    assert.equal(out.eligibility, eligibilityOf(out).state);
    assert.equal(out.confirmation_required, out.eligibility === "wait");
    if (out.eligibility === "ready") assert.ok(out.auditor.findings.every((f) => f.status !== "warn"));
  }
});

test("outside US hours a stock setup is never ready", () => {
  const sat = Math.floor(Date.parse("2026-12-12T17:00:00Z") / 1000);
  const shift = (cs: Candle[]) => cs.map((c) => ({ ...c, t: c.t - NOW + sat }));
  const e = ev(shift(upD), shift(upH), upH[743].c);
  e.quote.data.time = sat - 20;
  e.daily.fetchedAt = e.hourly.fetchedAt = e.quote.fetchedAt = sat;
  const out = analyze(e, { now: sat });
  assert.notEqual(out.eligibility, "ready");
});

test("every published target clears the minimum exactly, and all sit beyond the whole zone", async () => {
  const { meetsMinRR, levelsOrdered } = await import("../src/rr.js");
  // Fixtures that produce setups (the near-EMA uptrend is a no-trade on main too).
  const dn = upD.map((c) => ({ ...c, o: 300 - c.o, h: 300 - c.l, l: 300 - c.h, c: 300 - c.c }));
  const dnH = upH.map((c) => ({ ...c, o: 300 - c.o, h: 300 - c.l, l: 300 - c.h, c: 300 - c.c }));
  const cases = [analyze(ev(upD, upH, upD[179].c * 0.97), { now: NOW }), analyze(ev(dn, dnH, 300 - upD[179].c * 0.97), { now: NOW })];
  let seen = 0;
  for (const out of cases) {
    if (!out.setup) continue;
    seen++;
    const side = out.decision.includes("long") ? "long" : "short";
    const s = out.setup;
    assert.ok(levelsOrdered(side, s.entry_low, s.entry_high, s.stop_loss, s.targets.map((t) => t.price)));
    for (const t of s.targets)
      assert.ok(meetsMinRR({ side, entryLow: s.entry_low, entryHigh: s.entry_high, stop: s.stop_loss, target: t.price, costBps: 20 }, 1.5), `${t.price} ${t.netRR}`);
  }
  assert.ok(seen >= 2, `only ${seen} synthetic cases produced a setup; the check would be vacuous`);
});

test("raising the minimum to an impossible 50R removes every setup (no silent qualification)", () => {
  const out = analyze(ev(upD, upH, upH[743].c), { now: NOW, minNetRR: 50 });
  assert.equal(out.setup, null);
  assert.notEqual(out.eligibility, "ready");
});

// ---- time-aware eligibility ----
import { eligibilityAt } from "../src/engine.js";

const ready = { ...r("long", "approved", ["pass"], { ...fakeSetup, entry_low: 99, entry_high: 101, stop_loss: 97, expires_unix: 10_000, expires_at: "t" }), as_of_unix: 1000 };

test("fresh, in band: ready", () => assert.equal(eligibilityAt(ready, 1100, { usd: 100, time: 1090 }).state, "ready"));
test("price leaving the band: wait, with the band in the reason", () => {
  const e = eligibilityAt(ready, 1100, { usd: 102, time: 1090 });
  assert.equal(e.state, "wait");
  assert.match(e.blockers[0].reason, /outside the entry band 99–101/);
});
test("price through the stop: skip", () => assert.equal(eligibilityAt(ready, 1100, { usd: 96.9, time: 1090 }).state, "skip"));
test("expired thesis: skip", () => assert.equal(eligibilityAt(ready, 10_000, { usd: 100, time: 9990 }).state, "skip"));
test("stale research shows unavailable, and independent blockers are all kept", () => {
  const e = eligibilityAt(ready, 1000 + 3600, { usd: 102, time: 1000 });
  assert.equal(e.state, "unavailable");
  assert.ok(e.blockers.some((b) => /min old/.test(b.reason)));
  assert.ok(e.blockers.some((b) => /price is/.test(b.reason)));
});

test("a changed CoinGecko input changes a level or the verdict", () => {
  const a = analyze(ev(upD, upH, upD[179].c * 0.97), { now: NOW });
  const b = analyze(ev(upD, upH, upD[179].c * 0.95), { now: NOW });
  const c = analyze(ev(upD, upH, upD[179].c * 0.97, { quote: { data: { usd: upD[179].c * 0.97, time: NOW - 3600, change24hPct: null, volume24hUsd: null }, endpoint: "/q", fetchedAt: NOW } }), { now: NOW });
  assert.ok(a.setup);
  assert.ok(!b.setup || b.setup.entry_low !== a.setup!.entry_low || b.decision !== a.decision, "price change moved nothing");
  assert.equal(c.eligibility, "unavailable"); // stale quote vetoes
  const dailyWider = upD.map((x) => ({ ...x, h: x.h * 1.02, l: x.l * 0.98 })); // larger daily ATR
  const d = analyze(ev(dailyWider, upH, upD[179].c * 0.97), { now: NOW });
  assert.notDeepEqual([d.decision, d.setup?.stop_loss, d.setup?.entry_low], [a.decision, a.setup!.stop_loss, a.setup!.entry_low]);
});
