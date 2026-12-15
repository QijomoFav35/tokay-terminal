import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, pickStrike, validateRules, describeRules, lastFridayClose, HOUSE_AGENTS, type Series, type AgentRules } from "../src/agents.js";

const H = 3600;
const now = Date.parse("2026-12-15T15:00:00Z") / 1000; // Tuesday
const series = (symbol: string, from: number, to: number, spot = to): Series => ({
  symbol, spot, closes: Array.from({ length: 49 }, (_, i) => ({ t: now - (48 - i) * H, p: from + ((to - from) * i) / 48 })),
});
const base: AgentRules = { symbols: [], direction: "momentum", expiry: "1h", strikeSteps: 1, size: 1, perDay: 24 };

test("momentum follows the biggest qualifying move, contrarian fades it", () => {
  const data = [series("NVDAx", 100, 100.3), series("TSLAx", 100, 112)]; // TSLA +0.67% in 3h, NVDA flat
  const m = decide(base, data, now);
  assert.ok("symbol" in m && m.symbol === "TSLAx" && m.side === "call");
  const c = decide({ ...base, direction: "contrarian", expiry: "1d" }, [series("TSLAx", 100, 108)], now); // +3.8% in 24h
  assert.ok("symbol" in c && c.side === "put", JSON.stringify(c));
});

test("skips when nothing moved enough", () => {
  const r = decide(base, [series("NVDAx", 100, 100.1)], now);
  assert.ok("skip" in r);
});

test("weekend agent only trades on weekends", () => {
  assert.ok("skip" in decide({ ...base, direction: "weekend_gap", expiry: "1d" }, [series("NVDAx", 100, 105)], now));
  const sat = Date.parse("2026-12-19T15:00:00Z") / 1000;
  assert.equal(new Date(lastFridayClose(sat) * 1000).toISOString(), "2026-12-18T20:00:00.000Z");
  const s: Series = { symbol: "NVDAx", spot: 103, closes: [{ t: lastFridayClose(sat) - H, p: 100 }, { t: lastFridayClose(sat), p: 100 }] };
  const r = decide({ ...base, direction: "weekend_gap", expiry: "1d" }, [s], sat);
  assert.ok("symbol" in r && r.side === "call");
});

test("strike picks step out of the money from the nearest strike", () => {
  const g = [90, 95, 98, 100, 102, 105, 110];
  assert.equal(pickStrike(g, 100.4, "call", 1), 102);
  assert.equal(pickStrike(g, 100.4, "put", 2), 95);
  assert.equal(pickStrike(g, 100.4, "call", 0), 100);
  assert.equal(pickStrike(g, 112, "call", 2), 110);
});

test("rules from visitors are checked", () => {
  const ok = validateRules({ symbols: ["NVDAx"], direction: "calls", expiry: "1d", strikeSteps: 0, size: 2, perDay: 3 }, ["NVDAx"]);
  assert.equal(ok.size, 2);
  assert.throws(() => validateRules({ ...ok, size: 51 }, ["NVDAx"]));
  assert.throws(() => validateRules({ ...ok, symbols: ["DOGE"] }, ["NVDAx"]));
  assert.throws(() => validateRules({ ...ok, direction: "weekend_gap" as never }, ["NVDAx"]));
  assert.match(describeRules(ok), /NVDA, buys 1-day calls, at the price, 2 contracts a trade, at most 3 a day/);
  assert.equal(HOUSE_AGENTS.length, 11);
  assert.ok(HOUSE_AGENTS.every((a) => a.house && (a.everyMinutes ?? 60) >= 15));
  assert.equal(new Set(HOUSE_AGENTS.map((a) => a.id)).size, 11);
});
