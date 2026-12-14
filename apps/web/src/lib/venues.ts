import { Hyperliquid } from "@tokay/venues";

type G = typeof globalThis & { __tokayHL?: Hyperliquid };
/** One read-only Hyperliquid client per process (public data and public addresses only). */
export function hyperliquid(): Hyperliquid {
  const g = globalThis as G;
  if (!g.__tokayHL) g.__tokayHL = new Hyperliquid();
  return g.__tokayHL;
}
