import { test } from "node:test";
import assert from "node:assert/strict";
import { Hyperliquid, HL_MAP, isEvmAddress } from "../src/index.ts";

function fake(routes: (body: any) => unknown) {
  const seen: any[] = [];
  const fetcher = async (_u: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body));
    seen.push(b);
    return new Response(JSON.stringify(routes(b)));
  };
  return { hl: new Hyperliquid({ fetcher }), seen };
}

test("instruments map only matching markets and annualize funding", async () => {
  const { hl, seen } = fake((b) =>
    b.dex === "xyz"
      ? [{ universe: [{ name: "xyz:NVDA", maxLeverage: 10 }, { name: "xyz:GOLD", maxLeverage: 25 }] },
         [{ markPx: "128.3", oraclePx: "128.2", funding: "0.0000125", openInterest: "10", dayNtlVlm: "1000.4" }, { markPx: "3690", oraclePx: "3690", funding: "0", openInterest: "1", dayNtlVlm: "1" }]]
      : [{ universe: [{ name: "BTC", maxLeverage: 40 }, { name: "DOGE", maxLeverage: 10 }] },
         [{ markPx: "47000", oraclePx: "47001", funding: "-0.00001", openInterest: "5", dayNtlVlm: "9" }, { markPx: "0.1", oraclePx: "0.1", funding: "0", openInterest: "1", dayNtlVlm: "1" }]],
  );
  const ins = await hl.instruments();
  assert.deepEqual(ins.map((i) => i.symbol).sort(), ["BTC", "NVDAx"]);
  const nv = ins.find((i) => i.symbol === "NVDAx")!;
  assert.equal(nv.coin, "xyz:NVDA");
  assert.equal(nv.fundingAprPct, 10.95); // 0.0000125 * 24 * 365 * 100
  assert.ok(seen.some((b) => b.type === "metaAndAssetCtxs" && b.dex === "xyz"));
});

test("gold perp is not mapped to the GLD ETF token", () => {
  assert.equal(HL_MAP.GLDx, undefined);
});

test("account reads positions across both markets by public address only", async () => {
  const addr = "0x" + "ab".repeat(20);
  const { hl, seen } = fake((b) => ({
    marginSummary: { accountValue: b.dex === "xyz" ? "500.5" : "1000" },
    assetPositions: b.dex === "xyz"
      ? [{ position: { coin: "xyz:TSLA", szi: "-2", entryPx: "360", positionValue: "710", unrealizedPnl: "9.5", liquidationPx: "520", leverage: { value: 5 } } }]
      : [],
  }));
  const a = await hl.account(addr);
  assert.equal(a.accountValueUsd, 1500.5);
  assert.equal(a.positions[0].symbol, "TSLAx");
  assert.equal(a.positions[0].size, -2);
  assert.ok(seen.every((b) => b.type === "clearinghouseState" && b.user === addr));
  await assert.rejects(hl.account("not-an-address"));
  assert.ok(isEvmAddress(addr));
});
