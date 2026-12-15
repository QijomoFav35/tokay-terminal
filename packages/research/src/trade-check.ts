/**
 * Trade Check: one trader's what-if on top of shared research.
 *
 * Shared research says the direction, the levels and whether the setup is
 * ready. This module adds the personal part: at THIS order size and THIS loss
 * budget, with a real route quote, does the plan still fit?
 *
 * Long spot only. A spot buy cannot express a short: a short setup is shown as
 * Unavailable here, never converted into a buy.
 *
 * Cost sources are kept apart and never added twice:
 *   - entry: an actual Jupiter quote for the order size (USDC in, token out).
 *     Its effective price already includes route fees and price impact, so
 *     nothing else is added on entry;
 *   - exit: an actual Jupiter quote selling the same quantity now. Its cost
 *     fraction is applied to the stop and target prices: a MODELED exit, not a
 *     quote at those prices (slippage at a stop can be worse; gaps can skip it).
 *
 * Browser-safe: no Node imports. Gates compare exactly (see rr.ts).
 */
import { units, withinBudget } from "./rr.js";

export type CheckState = "fits_budget" | "wait" | "skip" | "unavailable" | "invalid";

export interface CheckBlocker {
  state: Exclude<CheckState, "fits_budget">;
  code: string;
  reason: string;
  /** What would change this blocker, when something can. */
  fix?: string;
}

export interface MintCheck {
  ok: boolean;
  mint: string;
  program: "spl-token" | "token-2022";
  decimals: number;
  /** UI units per raw unit, from the Token-2022 scaled-UI extension (1 when absent). */
  multiplier: number;
  reasons: string[];
}

export interface RouteQuote {
  /** symbol|size|direction the quote was requested for. Responses for another key are ignored. */
  key: string;
  fetchedAt: number; // unix seconds
  source: string; // e.g. "Jupiter Swap API v2 /order (quote only, no taker)"
  buy: { usdcIn: number; tokenOutUi: number; feeBps: number | null; router: string | null };
  sell: { tokenInUi: number; usdcOut: number; feeBps: number | null; router: string | null } | null;
}

export interface SharedView {
  symbol: string;
  direction: "long" | "short" | "none";
  /** Shared state from eligibilityAt with the fresh reference price. */
  shared: { state: "ready" | "wait" | "skip" | "unavailable"; blockers: { state: string; reason: string }[] };
  setup: null | {
    entry_low: number;
    entry_high: number;
    stop_loss: number;
    targets: { label?: string; price: number; basis: string }[];
  };
  reference: { usd: number; time: number } | null;
  /** When the research was computed (unix seconds). Required: research of unknown age is never actionable. */
  researchAsOf: number | null;
}

export interface CheckInput {
  view: SharedView;
  sizeUsd: number;
  budgetUsd: number;
  quote: RouteQuote | null;
  quoteError?: string | null;
  mint: MintCheck | null;
  now: number;
  minRR?: number;
  maxQuoteAgeSecs?: number;
  /** CoinGecko reference price age limit (s). */
  maxReferenceAgeSecs?: number;
  /** Research age limit (s). */
  maxResearchAgeSecs?: number;
  maxBasisGapPct?: number;
  /** Fair value from the perps that track the asset; a buy well above it waits. */
  fairValue?: FairValue | null;
}

export interface CheckNumbers {
  limits?: { entryCeiling: number; remainingBps: number; binding: string };
  quantity: number;
  buyPrice: number; // USDC per token, all entry costs included (actual quote)
  entryCostPct: number; // vs CoinGecko reference
  exitCostPct: number; // from the actual sell quote, applied to modeled exits
  lossAtStop: number; // modeled
  target: { label: string; price: number; gain: number; netRR: number };
  allTargets: { label: string; price: number; gain: number; netRR: number }[];
  /** Largest size whose modeled loss fits the budget at today's cost rates. Provisional until requoted. */
  maxSizeWithinBudget: number | null;
}

export interface CheckResult {
  state: CheckState;
  blockers: CheckBlocker[];
  numbers: CheckNumbers | null;
  requestKey: string;
}

export const quoteKey = (symbol: string, sizeUsd: number, direction: string) => `${symbol}|${sizeUsd.toFixed(2)}|${direction}`;

const RANK: Record<CheckState, number> = { fits_budget: 0, wait: 1, unavailable: 2, skip: 3, invalid: 4 };

/** Exact ratio check on dollar amounts: gain / loss >= min, no float division. */
export function ratioAtLeast(gain: number, loss: number, min: number): boolean {
  const g = units(gain), l = units(loss);
  if (l <= 0n || g <= 0n) return false;
  return g * 10_000n >= l * BigInt(Math.round(min * 10_000));
}

const refValid = (value: number) => Number.isFinite(value) && value > 0;
const trunc2 = (x: number) => Math.trunc(x * 100) / 100;

import { MAX_PREMIUM_PCT, premiumPct, type FairValue } from "./fair-value.js";

export function tradeCheck(i: CheckInput): CheckResult {
  const minRR = i.minRR ?? 1.5;
  const maxAge = i.maxQuoteAgeSecs ?? 30;
  const maxGap = i.maxBasisGapPct ?? 1;
  const v = i.view;
  const requestKey = quoteKey(v.symbol, i.sizeUsd, v.direction);
  const blockers: CheckBlocker[] = [];
  const done = (numbers: CheckNumbers | null): CheckResult => ({
    state: blockers.reduce<CheckState>((a, b) => (RANK[b.state] > RANK[a] ? b.state : a), "fits_budget"),
    blockers, numbers, requestKey,
  });

  // 1. Input. Nothing else is evaluated on invalid input.
  if (!Number.isFinite(i.sizeUsd) || i.sizeUsd <= 0) blockers.push({ state: "invalid", code: "size", reason: "Order size must be a positive number of USDC." });
  if (!Number.isFinite(i.budgetUsd) || i.budgetUsd <= 0) blockers.push({ state: "invalid", code: "budget", reason: "Risk budget must be a positive number of USD." });
  if (blockers.length) return done(null);

  // 2. Direction. A spot buy never stands in for a short.
  if (v.direction === "short")
    blockers.push({ state: "unavailable", code: "short_on_spot", reason: `The research leans SHORT on ${v.symbol}. A spot buy cannot express a short.`, fix: "Where Hyperliquid lists the same asset, short it there below; otherwise there is no short here." });

  // 3. Shared research state, plus our own age checks against the caller's clock: a page
  // left open must not keep showing a verdict built on evidence that has since gone stale.
  for (const b of v.shared.blockers) blockers.push({ state: b.state as CheckBlocker["state"], code: "research", reason: b.reason });
  if (v.shared.state !== "ready" && !v.shared.blockers.length)
    blockers.push({ state: v.shared.state === "wait" ? "wait" : v.shared.state === "skip" ? "skip" : "unavailable", code: "research", reason: `Shared research is ${v.shared.state}.` });
  const maxRef = i.maxReferenceAgeSecs ?? 600, maxRes = i.maxResearchAgeSecs ?? 1800;
  if (!v.reference) blockers.push({ state: "unavailable", code: "reference", reason: "No CoinGecko reference price." });
  else if (i.now - v.reference.time > maxRef)
    blockers.push({ state: "unavailable", code: "stale_reference", reason: `The CoinGecko price is ${i.now - v.reference.time}s old (limit ${maxRef}s).`, fix: "Reload the market." });
  if (v.researchAsOf === null) blockers.push({ state: "unavailable", code: "stale_research", reason: "The research time is unknown." });
  else if (i.now - v.researchAsOf > maxRes)
    blockers.push({ state: "unavailable", code: "stale_research", reason: `The research is ${Math.round((i.now - v.researchAsOf) / 60)} min old (limit ${maxRes / 60} min).`, fix: "Reload the market." });
  // A short is not quoted on spot: stop after the reasons that apply, with no quote noise.
  if (v.direction === "short") return done(null);
  if (!v.setup || v.direction === "none") {
    if (!blockers.length) blockers.push({ state: "skip", code: "no_setup", reason: "The research has no setup for this market." });
    return done(null);
  }

  // 4. Mint, decimals and price basis must be verified before any quote is read.
  // Fair value on the CoinGecko price first; the all-in quoted buy price replaces it once a quote exists.
  const fairCheck = (price: number, basis: string) => {
    if (!i.fairValue || v.direction !== "long") return;
    const prem = premiumPct(price, i.fairValue);
    if (prem > MAX_PREMIUM_PCT) blockers.push({ state: "wait", code: "above_fair_value", reason: `${basis} for ${v.symbol} is ${prem.toFixed(2)}% above its fair value of $${i.fairValue.usd.toFixed(2)} (median perp price on ${i.fairValue.venues.join(", ")}). Buying now overpays for the same exposure.`, fix: "Wait for the gap to close." });
  };
  if (!i.mint) blockers.push({ state: "unavailable", code: "mint", reason: "The token mint could not be verified, so a quote cannot be converted." });
  else if (!i.mint.ok) for (const r of i.mint.reasons) blockers.push({ state: "unavailable", code: "mint", reason: r });

  // 5. Quote: present, for this exact request, and fresh.
  const q = i.quote;
  if (!q) blockers.push({ state: "unavailable", code: "no_quote", reason: i.quoteError ? `No route quote: ${i.quoteError}` : "No route quote yet.", fix: "Requote." });
  else if (q.key !== requestKey) blockers.push({ state: "unavailable", code: "quote_mismatch", reason: "The quote was for a different market, size or direction.", fix: "Requote at this size." });
  else if (i.now - q.fetchedAt > maxAge) blockers.push({ state: "unavailable", code: "quote_stale", reason: `The quote is ${i.now - q.fetchedAt}s old (limit ${maxAge}s).`, fix: "Requote." });
  if (!q || q.key !== requestKey || i.now - q.fetchedAt > maxAge || !i.mint?.ok || v.direction !== "long" || !v.reference) {
    if (v.reference) fairCheck(v.reference.usd, "The CoinGecko price");
    return done(null);
  }

  if (q.buy.usdcIn !== i.sizeUsd || !Number.isFinite(q.buy.tokenOutUi) || !refValid(v.reference.usd)
      || !Number.isFinite(q.fetchedAt) || q.fetchedAt > i.now || !v.setup.targets.length
      || (q.sell && (!refValid(q.sell.usdcOut) || !refValid(q.sell.tokenInUi)))) {
    blockers.push({ state: "unavailable", code: "route_data", reason: "Route amount, time or market evidence does not match this request." });
    return done(null);
  }
  const qty = q.buy.tokenOutUi;
  if (!(qty > 0)) {
    blockers.push({ state: "invalid", code: "zero_quantity", reason: `At $${i.sizeUsd} the route returns no tokens.`, fix: "Increase the order size." });
    return done(null);
  }
  const buyPrice = q.buy.usdcIn / qty;
  fairCheck(buyPrice, "The all-in buy price");
  const ref = v.reference.usd;
  const entryCostPct = (buyPrice / ref - 1) * 100;
  if (!q.sell || !(q.sell.tokenInUi > 0) || Math.abs(q.sell.tokenInUi - qty) / qty > 0.001) {
    blockers.push({ state: "unavailable", code: "no_exit_quote", reason: "No sell quote for the same quantity, so exits cannot be modeled.", fix: "Requote." });
    return done(null);
  }
  const basis = checkPriceBasis({ multiplier: i.mint.multiplier, buyPriceUi: buyPrice, sellPriceUi: q.sell.usdcOut / q.sell.tokenInUi, reference: ref, maxRouteGapPct: maxGap });
  if (!basis.ok) {
    blockers.push({ state: "unavailable", code: "basis", reason: basis.reason });
    return done(null); // never compute personal numbers on an unverified unit basis
  }
  // Exit cost from the actual sell quote, floored at zero so rounding never models a gain.
  const exitCost = Math.max(0, 1 - q.sell.usdcOut / (q.sell.tokenInUi * ref));
  const s = v.setup;
  const pm = positionMath({ sizeUsd: i.sizeUsd, budgetUsd: i.budgetUsd, quantity: qty, exitCostFraction: exitCost, stop: s.stop_loss, targets: s.targets, minRR });
  const { lossAtStop, target, allTargets, maxSizeWithinBudget: maxSize } = pm;

  // 6. Personal checks, exact, every independent failure listed.
  if (!(lossAtStop > 0)) blockers.push({ state: "invalid", code: "geometry", reason: "The modeled loss at the stop is not positive; the levels do not fit a long." });
  if (lossAtStop > 0 && !pm.fitsBudget)
    blockers.push({
      state: "skip", code: "budget",
      reason: `Modeled loss at the stop is $${lossAtStop.toFixed(2)}, $${(lossAtStop - i.budgetUsd).toFixed(2)} over your $${i.budgetUsd.toFixed(2)} budget.`,
      fix: maxSize && maxSize > 0 ? `About $${maxSize.toLocaleString("en-US")} or less would fit at today's cost rates. Provisional: requote at that size to confirm.` : "Raise the budget.",
    });
  if (lossAtStop > 0 && !pm.meetsMinRR)
    blockers.push({
      state: "skip", code: "reward_risk",
      reason: `At $${i.sizeUsd.toLocaleString("en-US")} the nearest target ${target.label} pays ${target.netRR.toFixed(2)}R net after quoted costs, below ${minRR}R.`,
      fix: `Quoted costs here are ${((buyPrice / ref - 1) * 100).toFixed(2)}% in and ${(exitCost * 100).toFixed(2)}% out. Requote at a smaller size to see if lower costs lift ${target.label} to ${minRR}R; if they do not, this target does not pay enough for spot costs. A further target never qualifies a nearer one.`,
    });

  const limits = entryLimits(qty, buyPrice, exitCost, s.stop_loss, target.price, i.budgetUsd, minRR, s.entry_high, i.fairValue?.usd);
  return done({
    limits, quantity: qty, buyPrice, entryCostPct, exitCostPct: exitCost * 100, lossAtStop, target, allTargets,
    maxSizeWithinBudget: maxSize,
  });
}

/** Mint verification from on-chain mint data and CoinGecko's listing. Pure; the IO lives in the web app. */
export function verifyMint(a: {
  mint: string;
  owner: string;
  decimals: number;
  cgDecimals: number | null;
  scaled: { multiplier: string; newMultiplier: string; newMultiplierEffectiveTimestamp: number } | null;
  now: number;
  windowSecs?: number;
}): MintCheck {
  const reasons: string[] = [];
  const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const TOKEN22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
  const program = a.owner === TOKEN22 ? "token-2022" : "spl-token";
  if (a.owner !== TOKEN && a.owner !== TOKEN22) reasons.push(`Mint ${a.mint} is not owned by a token program.`);
  if (a.cgDecimals !== null && a.cgDecimals !== a.decimals) reasons.push(`Decimals disagree: on-chain ${a.decimals}, CoinGecko ${a.cgDecimals}.`);
  let multiplier = 1;
  if (a.scaled) {
    const w = a.windowSecs ?? 86_400;
    const ts = a.scaled.newMultiplierEffectiveTimestamp;
    multiplier = Number(a.now >= ts ? a.scaled.newMultiplier : a.scaled.multiplier);
    if (!(multiplier > 0)) reasons.push("The scaled-UI multiplier is not a positive number.");
    if (ts > 0 && Math.abs(a.now - ts) < w && a.scaled.newMultiplier !== a.scaled.multiplier)
      reasons.push(`The token's scaled-UI multiplier changes within 24 h of now (effective ${new Date(ts * 1000).toISOString()}); quotes and prices may use different bases.`);
  }
  return { ok: reasons.length === 0, mint: a.mint, program, decimals: a.decimals, multiplier, reasons };
}


export interface BasisCheck {
  ok: boolean;
  reason: string;
  midGapUiPct: number;
  midGapRawPct: number;
  spreadPct: number;
}

/**
 * Decides whether quote amounts converted to UI units (raw x effective
 * multiplier) are on the same unit basis as the CoinGecko price. See
 * docs/price-basis.md. One comparison against one oracle is not enough, so:
 *   - the buy and sell quotes for the same quantity give a mid (geometric mean)
 *     with the spread and fees removed;
 *   - that mid is computed on both candidate bases: UI units, and raw units
 *     (price per raw unit = price per UI unit x multiplier);
 *   - with multiplier 1 the bases coincide: only route sanity is checked;
 *   - otherwise the UI basis is accepted only if its mid is within 0.5% of
 *     CoinGecko, it beats the raw basis by at least half the multiplier's
 *     deviation, and the spread is narrower than that deviation (else the two
 *     bases cannot be told apart from these quotes). Anything else blocks.
 */
export function checkPriceBasis(a: { multiplier: number; buyPriceUi: number; sellPriceUi: number; reference: number; maxRouteGapPct?: number }): BasisCheck {
  const maxGap = a.maxRouteGapPct ?? 1;
  const mid = Math.sqrt(a.buyPriceUi * a.sellPriceUi);
  const spreadPct = (a.buyPriceUi / a.sellPriceUi - 1) * 100;
  const gapUi = (mid / a.reference - 1) * 100;
  const gapRaw = ((mid * a.multiplier) / a.reference - 1) * 100;
  const dev = Math.abs(a.multiplier - 1) * 100;
  const base = { midGapUiPct: gapUi, midGapRawPct: gapRaw, spreadPct };
  if (!(a.multiplier > 0) || !(mid > 0) || !(spreadPct >= 0))
    return { ok: false, reason: "Price basis uncertain: the quotes or the multiplier are not usable.", ...base };
  if (Math.abs(gapUi) > maxGap)
    return { ok: false, reason: `Price basis or route unverified: the quote mid is ${gapUi.toFixed(2)}% from CoinGecko (limit ${maxGap}%).`, ...base };
  if (dev < 1e-9) return { ok: true, reason: "No scaled-UI multiplier: raw and UI units coincide.", ...base };
  const separated = Math.abs(gapRaw) - Math.abs(gapUi) >= dev / 2;
  if (Math.abs(gapUi) <= 0.5 && separated && spreadPct < dev)
    return { ok: true, reason: `UI basis confirmed: quote mid ${gapUi.toFixed(3)}% from CoinGecko on UI units vs ${gapRaw.toFixed(3)}% on raw units (multiplier ${a.multiplier}, spread ${spreadPct.toFixed(3)}%).`, ...base };
  return {
    ok: false,
    reason: `Price basis uncertain: the quote mid is ${gapUi.toFixed(3)}% from CoinGecko on UI units and ${gapRaw.toFixed(3)}% on raw units, with a ${spreadPct.toFixed(3)}% spread against a ${dev.toFixed(3)}% multiplier deviation. These quotes cannot tell the units apart, so no numbers are shown.`,
    ...base,
  };
}


export interface PositionMath {
  lossAtStop: number;
  target: { label: string; price: number; gain: number; netRR: number };
  allTargets: { label: string; price: number; gain: number; netRR: number }[];
  maxSizeWithinBudget: number | null;
  fitsBudget: boolean;
  meetsMinRR: boolean;
}

/**
 * The sizing arithmetic shared by the live Trade Check and the educational
 * example, so the example demonstrates exactly the math the desk uses.
 * Long spot: you spend sizeUsd for `quantity` tokens; an exit at price P returns
 * quantity x P x (1 - exitCostFraction). Comparisons are exact (see rr.ts).
 */
export function positionMath(a: {
  sizeUsd: number; budgetUsd: number; quantity: number; exitCostFraction: number;
  stop: number; targets: { label?: string; price: number }[]; minRR: number;
}): PositionMath {
  const exitValue = (price: number) => a.quantity * price * (1 - a.exitCostFraction);
  const lossAtStop = a.sizeUsd - exitValue(a.stop);
  const allTargets = a.targets.map((t, k) => {
    const gain = exitValue(t.price) - a.sizeUsd;
    return { label: t.label ?? `T${k + 1}`, price: t.price, gain, netRR: lossAtStop > 0 ? trunc2(gain / lossAtStop) : 0 };
  });
  const target = allTargets[0]; // the nearest published target; a further one never stands in for it
  return {
    lossAtStop, target, allTargets,
    maxSizeWithinBudget: lossAtStop > 0 ? Math.floor((a.sizeUsd * a.budgetUsd) / lossAtStop) : null,
    fitsBudget: lossAtStop > 0 && withinBudget(lossAtStop, a.budgetUsd),
    meetsMinRR: lossAtStop > 0 && ratioAtLeast(target.gain, lossAtStop, a.minRR),
  };
}

// Ceiling at fixed quantity. This is a sensitivity calculation, never a new route.
export function entryLimits(q: number, paid: number, exit: number, stop: number,
  target: number, budget: number, floor: number, high: number, fair?: number) {
  const net = 1 - exit;
  const bounds = [
    { binding: "Loss budget", price: stop * net + budget / q },
    { binding: "Reward / risk", price: net * (target + floor * stop) / (1 + floor) },
    { binding: "Entry band", price: high },
  ];
  if (fair != null) bounds.push({ binding: "Fair value", price: fair * (1 + MAX_PREMIUM_PCT / 100) });
  const { binding, price } = bounds.reduce((a, b) => a.price <= b.price ? a : b);
  return { binding, entryCeiling: price, remainingBps: (price / paid - 1) * 10000 };
}

// Recheck both the expected and minimum order quantities with separate sell evidence.
export function finalAssessment(input: CheckInput, qty: number, proceeds: number, now: number) {
  const { view, quote, sizeUsd, budgetUsd } = input;
  const s = view.setup;
  if (!s || !quote || !view.reference || view.direction !== "long" || view.shared.state !== "ready"
    || ![qty, proceeds, sizeUsd, budgetUsd, view.reference.usd, now, quote.fetchedAt, view.reference.time, view.researchAsOf]
      .every(x => x != null && Number.isFinite(x) && x > 0)
    || quote.fetchedAt > now || view.reference.time > now || view.researchAsOf! > now
    || quote.buy.usdcIn !== sizeUsd || quote.key !== quoteKey(view.symbol, sizeUsd, "long")) return null;
  const price = sizeUsd / qty;
  if (price < s.entry_low || price > s.entry_high || !(s.stop_loss < price)
    || !s.targets.length || s.targets.some(t => !(t.price > price))) return null;
  const result = tradeCheck({ ...input, now, quote: { ...quote,
    buy: { ...quote.buy, tokenOutUi: qty },
    sell: { tokenInUi: qty, usdcOut: proceeds, router: null, feeBps: null },
  } });
  return result.state === "fits_budget" ? result.numbers : null;
}

export function sampleSizes(size: number) {
  const cents = Math.round(size * 100);
  if (!Number.isFinite(size) || size < 1 || size > 100000 || cents / 100 !== size) return [];
  return [...new Set([1, 2, 3, 4].map(n => Math.floor(cents * n / 4) / 100).filter(n => n >= 1))];
}

export function compareSizes(input: CheckInput, quotes: RouteQuote[]) {
  const rows = sampleSizes(input.sizeUsd).map(size => {
    const quote = quotes.find(q => q.key === quoteKey(input.view.symbol, size, "long") && q.buy.usdcIn === size
      && q.fetchedAt <= input.now && q.fetchedAt > input.now - 30);
    const result = tradeCheck({ ...input, sizeUsd: size, quote: quote ?? null });
    const price = result.numbers?.buyPrice;
    const s = input.view.setup;
    const fits = !!(quote && result.state === "fits_budget" && price && s && price >= s.entry_low && price <= s.entry_high);
    return { size, result, fits, quotedAt: quote?.fetchedAt };
  });
  const request = rows[rows.length - 1];
  const largest = rows.filter(r => r.fits).pop()?.size ?? null;
  const resize = !!(largest && largest < input.sizeUsd && request?.quotedAt && request.result.numbers
    && request.result.state === "skip" && request.result.blockers.every(b => ["budget", "reward_risk"].includes(b.code)));
  return { rows, largest, resize };
}
