/**
 * Server side of a Hyperliquid short: reads the research, the live market and
 * the user's margin, and returns the exact orders planShort allows. Read-only:
 * the user's own wallet (through a trading key it approves) signs the orders.
 */
import { HL_MAP, Hyperliquid, isEvmAddress } from "@tokay/venues";
import { HttpTransport } from "@nktkas/hyperliquid";
import { SymbolConverter } from "@nktkas/hyperliquid/utils";
import { deskView } from "./desk";
import { planShort, type PerpPlan } from "./perps-plan";

const hl = new Hyperliquid();
type G = typeof globalThis & { __tokayHlConv?: { at: number; c: Promise<SymbolConverter> } };
function converter() {
  const g = globalThis as G;
  if (!g.__tokayHlConv || Date.now() - g.__tokayHlConv.at > 3_600_000)
    g.__tokayHlConv = { at: Date.now(), c: SymbolConverter.create({ transport: new HttpTransport(), dexs: ["xyz"] }) };
  return g.__tokayHlConv.c;
}

async function withdrawable(user: string, dex: string): Promise<number> {
  const r = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15_000),
    body: JSON.stringify(dex ? { type: "clearinghouseState", user, dex } : { type: "clearinghouseState", user }),
  });
  if (!r.ok) throw new Error(`Hyperliquid ${r.status}`);
  const j = (await r.json()) as { withdrawable?: string };
  return Number(j.withdrawable ?? 0);
}

export interface PerpPlanResponse {
  available: boolean;
  reason?: string;
  symbol: string;
  coin?: string;
  dex?: string;
  assetId?: number;
  markPx?: number;
  setup?: { entry_low: number; entry_high: number; stop_loss: number; target: number; expires_unix: number };
  plan?: PerpPlan;
}

export async function perpPlan(symbol: string, user: string, sizeUsd: number, budgetUsd: number): Promise<PerpPlanResponse> {
  const map = HL_MAP[symbol];
  if (!map) return { available: false, symbol, reason: "No Hyperliquid perp tracks this exact asset, so no short is offered." };
  if (!isEvmAddress(user)) return { available: false, symbol, reason: "Connect an EVM wallet (0x address) for Hyperliquid." };
  const view = await deskView(symbol);
  const r = view?.research;
  if (!r || r.direction !== "short" || !r.setup?.targets.length) return { available: false, symbol, reason: "Shorts follow a short research setup; this market has none now." };
  if (view!.shared.state !== "ready") return { available: false, symbol, reason: view!.shared.blockers.map((b) => b.reason).join(" ") || `Research is ${view!.shared.state}.` };
  const [inst, conv, free] = await Promise.all([hl.instruments(), converter(), withdrawable(user, map.dex)]);
  const i = inst.find((x) => x.coin === map.coin);
  const assetId = conv.getAssetId(map.coin), szDecimals = conv.getSzDecimals(map.coin);
  if (!i || assetId === undefined || szDecimals === undefined) return { available: false, symbol, reason: `Hyperliquid market ${map.coin} is not available right now.` };
  const setup = { entry_low: r.setup.entry_low, entry_high: r.setup.entry_high, stop_loss: r.setup.stop_loss, target: r.setup.targets[0].price, expires_unix: r.setup.expires_unix };
  const plan = planShort({ setup, market: { coin: map.coin, assetId, szDecimals, maxLeverage: i.maxLeverage, markPx: i.markPx }, sizeUsd, budgetUsd, withdrawableUsd: free, now: Math.floor(Date.now() / 1000) });
  return { available: true, symbol, coin: map.coin, dex: map.dex, assetId, markPx: i.markPx, setup, plan };
}
