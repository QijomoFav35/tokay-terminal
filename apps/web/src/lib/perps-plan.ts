/**
 * A short on Hyperliquid, planned from the research. Pure: given the setup, the
 * live mark and the user's margin, it returns the exact orders to sign or the
 * reasons there are none. The server computes it; the browser signs exactly it.
 *
 *  - Entry only inside the research entry band, as an IOC sell limited to
 *    0.5% below the mark.
 *  - Size = the smaller of the order size and what the loss budget allows at
 *    the research stop, after an assumed 0.2% round-trip cost; at least $10.
 *  - Net reward/risk to the first target at least 1.5 after costs.
 *  - Isolated leverage, at most 3x; the margin must already be on that market.
 *  - Take-profit and stop attached as reduce-only trigger orders (normalTpsl).
 */
export interface PerpSetup { entry_low: number; entry_high: number; stop_loss: number; target: number; expires_unix: number }
export interface PerpMarket { coin: string; assetId: number; szDecimals: number; maxLeverage: number; markPx: number }
export interface PerpInput { setup: PerpSetup; market: PerpMarket; sizeUsd: number; budgetUsd: number; withdrawableUsd: number; now: number; costPct?: number; minRR?: number }

export interface PerpOrder { a: number; b: boolean; p: string; s: string; r: boolean; t: { limit: { tif: "Ioc" } } | { trigger: { isMarket: true; triggerPx: string; tpsl: "tp" | "sl" } } }

export interface PerpPlan {
  ok: boolean;
  reasons: string[];
  coin: string;
  qty: number;
  notionalUsd: number;
  leverage: number;
  marginUsd: number;
  lossAtStopUsd: number;
  gainAtTargetUsd: number;
  netRR: number;
  orders: PerpOrder[];
}

const MAX_PERP_DECIMALS = 6;

/** Hyperliquid price rule: at most 5 significant figures and 6 - szDecimals decimals; integers always allowed. */
export function hlPrice(px: number, szDecimals: number): string {
  if (Number.isInteger(px)) return String(px);
  const sig = Number(px.toPrecision(5));
  const dec = Math.max(0, MAX_PERP_DECIMALS - szDecimals);
  return String(Number(sig.toFixed(dec)));
}

export function hlSize(qty: number, szDecimals: number): number {
  const f = 10 ** szDecimals;
  return Math.floor(qty * f + 1e-9) / f;
}

export function planShort(i: PerpInput): PerpPlan {
  const cost = (i.costPct ?? 0.2) / 100;
  const minRR = i.minRR ?? 1.5;
  const { setup: s, market: m } = i;
  const px = m.markPx;
  const reasons: string[] = [];
  const empty = (): PerpPlan => ({ ok: false, reasons, coin: m.coin, qty: 0, notionalUsd: 0, leverage: 0, marginUsd: 0, lossAtStopUsd: 0, gainAtTargetUsd: 0, netRR: 0, orders: [] });

  if (!(i.sizeUsd > 0) || !(i.budgetUsd > 0)) { reasons.push("Size and loss budget must be positive."); return empty(); }
  if (i.now >= s.expires_unix) reasons.push("The setup has expired.");
  if (!(s.stop_loss > px && s.target < px)) reasons.push("For a short the stop must be above and the target below the current price.");
  if (px < s.entry_low || px > s.entry_high) reasons.push(`Price ${px} is outside the entry band ${s.entry_low}–${s.entry_high}.`);
  if (reasons.length) return empty();

  const riskPer = s.stop_loss - px + cost * px;
  const rewardPer = px - s.target - cost * px;
  const netRR = rewardPer / riskPer;
  if (netRR < minRR) reasons.push(`Net reward/risk is ${netRR.toFixed(2)}, below ${minRR}.`);
  const qty = hlSize(Math.min(i.sizeUsd / px, i.budgetUsd / riskPer), m.szDecimals);
  const notional = qty * px;
  if (notional < 10) reasons.push(`At this size and budget the position is $${notional.toFixed(2)}; Hyperliquid's minimum is $10.`);
  const leverage = Math.max(1, Math.min(3, m.maxLeverage));
  const margin = notional / leverage;
  if (i.withdrawableUsd < margin) reasons.push(`This needs $${margin.toFixed(2)} of margin on the ${m.coin.includes(":") ? m.coin.split(":")[0] : "main"} market; you have $${i.withdrawableUsd.toFixed(2)} available there.`);

  const sz = String(qty);
  const orders: PerpOrder[] = [
    { a: m.assetId, b: false, p: hlPrice(px * 0.995, m.szDecimals), s: sz, r: false, t: { limit: { tif: "Ioc" } } },
    { a: m.assetId, b: true, p: hlPrice(s.target * 1.05, m.szDecimals), s: sz, r: true, t: { trigger: { isMarket: true, triggerPx: hlPrice(s.target, m.szDecimals), tpsl: "tp" } } },
    { a: m.assetId, b: true, p: hlPrice(s.stop_loss * 1.1, m.szDecimals), s: sz, r: true, t: { trigger: { isMarket: true, triggerPx: hlPrice(s.stop_loss, m.szDecimals), tpsl: "sl" } } },
  ];
  return {
    ok: reasons.length === 0, reasons, coin: m.coin, qty, notionalUsd: notional, leverage, marginUsd: margin,
    lossAtStopUsd: qty * riskPer, gainAtTargetUsd: qty * rewardPer, netRR, orders: reasons.length ? [] : orders,
  };
}
