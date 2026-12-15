// Replays the house agents hour by hour over the last 30 days. Each decision sees only
// the 60 days of Hyperliquid hourly prices before it; contracts are priced with the live
// pricing code and settled on the price at expiry. Three versions per agent: its rule
// alone, the rule plus the history check, and both plus a perp-funding veto (rejected).
// Run from apps/web: node scripts/agents-replay.mjs  → writes proofs/agents/edge-check.json
import { writeFileSync, mkdirSync } from "node:fs";
import { quote, paramsFor, seasonalVol, strikeGrid, capWidth, nextExpiry } from "@tokay/options";
import { HOUSE_AGENTS, decide, pickStrike, edgeCheck, EDGE_MIN_SAMPLES, EDGE_MARGIN } from "@tokay/options/agents";
import { HL_MAP } from "@tokay/venues";

const post = (b) => fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const SYMS = ["NVDAx", "TSLAx", "AAPLx", "AMZNx", "METAx", "GOOGLx", "AMDx", "COINx", "HOODx", "CRCLx", "MSTRx"];
const end = Math.floor(Date.now() / 3_600_000) * 3_600_000, start = end - 95 * 86_400_000;
const H = {}, F = {};
for (const s of SYMS) {
  const coin = HL_MAP[s].coin;
  H[s] = (await post({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: start, endTime: end } })).map((x) => ({ t: Math.round((x.T + 1) / 1000), p: +x.c })).filter((x) => x.p > 0);
  const f = []; let t = start;
  for (let k = 0; k < 10; k++) { const r = await post({ type: "fundingHistory", coin, startTime: t }); if (!r.length) break; f.push(...r); t = r.at(-1).time + 1; if (r.length < 500) break; }
  F[s] = f.map((x) => ({ t: Math.round(x.time / 1000), r: +x.fundingRate }));
}
const at = (a, t) => { let v = null; for (const c of a) { if (c.t <= t) v = c.p; else break; } return v; };
const veto = (s, side, now) => {
  const h = F[s].filter((x) => x.t <= now && x.t > now - 60 * 86400).map((x) => x.r);
  if (h.length < 200) return false;
  const v = h.at(-1), pc = h.filter((x) => x < v).length / h.length;
  return side === "call" ? pc >= 0.8 : pc <= 0.2;
};
const t0 = end / 1000 - 30 * 86400, t1 = end / 1000 - 86400 - 3600;
const agents = [];
for (const def of HOUSE_AGENTS) {
  if (def.rules.direction === "value" || def.rules.direction === "weekend_gap") continue;
  const r = { rule: [0, 0, 0], check: [0, 0, 0], checkPlusFunding: [0, 0, 0] };
  for (let now = t0; now < t1; now += 3600) {
    const data = SYMS.filter((s) => !def.rules.symbols.length || def.rules.symbols.includes(s)).map((s) => { const closes = H[s].filter((c) => c.t <= now && c.t > now - 61 * 86400); const spot = closes.at(-1)?.p; return spot ? { symbol: s, spot, closes } : null; }).filter(Boolean);
    const it = decide(def.rules, data, now);
    if (!("symbol" in it)) continue;
    const d = data.find((x) => x.symbol === it.symbol);
    const strike = pickStrike(strikeGrid(d.spot), d.spot, it.side, def.rules.strikeSteps);
    const expiry = nextExpiry(def.rules.expiry, now), vol = seasonalVol(d.closes, now, expiry);
    if (vol === null) continue;
    const width = capWidth(strike), hrs = (expiry - now) / 3600;
    const q = quote({ side: it.side, spot: d.spot, strike, width, hoursToExpiry: hrs, vol, size: 1 }, paramsFor(def.rules.expiry));
    const st = at(H[it.symbol], expiry);
    if (!st) continue;
    const pay = Math.min(width, Math.max(0, it.side === "call" ? st - strike : strike - st));
    const add = (k) => { r[k][0]++; r[k][1] += q.totalCost; r[k][2] += pay; };
    add("rule");
    if (edgeCheck({ rules: def.rules, series: d, side: it.side, strike, width, hoursToExpiry: hrs, costPerContract: q.totalCost }).ok) {
      add("check");
      if (!veto(it.symbol, it.side, now)) add("checkPlusFunding");
    }
  }
  const f = ([n, c, p]) => ({ trades: n, costUsdc: +c.toFixed(2), paidUsdc: +p.toFixed(2), netUsdc: +(p - c).toFixed(2), returnPct: c ? +((p / c - 1) * 100).toFixed(1) : null });
  agents.push({ agent: def.name, rule: f(r.rule), check: f(r.check), checkPlusFunding: f(r.checkPlusFunding) });
}
const sum = (k) => +agents.reduce((a, x) => a + x[k].netUsdc, 0).toFixed(2);
const out = {
  window: { from: new Date(t0 * 1000).toISOString(), to: new Date(t1 * 1000).toISOString() },
  method: "Hourly replay; one contract per signal; each decision sees only the 60 days before it; priced with the site's pricing code (markup included); settled on the Hyperliquid perp close at expiry. Value and weekend agents are not replayed.",
  check: { minSamples: EDGE_MIN_SAMPLES, margin: EDGE_MARGIN },
  fundingVeto: "Rejected: no calls when Hyperliquid funding is in its top 20% of the last 60 days, no puts in its bottom 20%.",
  totals: { ruleNetUsdc: sum("rule"), checkNetUsdc: sum("check"), checkPlusFundingNetUsdc: sum("checkPlusFunding") },
  agents,
};
mkdirSync("../../proofs/agents", { recursive: true });
writeFileSync("../../proofs/agents/edge-check.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out.totals), out.window);
for (const a of agents) console.log(a.agent, a.rule.netUsdc, a.rule.returnPct, "|", a.check.trades, a.check.netUsdc, a.check.returnPct, "|", a.checkPlusFunding.netUsdc);
