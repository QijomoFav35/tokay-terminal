/**
 * Runs every setup on CoinGecko hourly history (default 90 days) for each asset,
 * prints the metrics and the SHA-256 of each result, and writes the canonical
 * JSON files to BACKTEST_DIR (default ./backtests).
 *
 *   COINGECKO_PRO_API_KEY=... tsx scripts/backtest-report.ts
 */
import { fetchHourlySeries, runBacktest, SETUPS, FileBacktestStore } from "../packages/backtest/src/index.ts";

const assets = (process.env.ASSETS ?? "NVDAx,TSLAx").split(",");
const days = Number(process.env.DAYS ?? 90);
const store = new FileBacktestStore(process.env.BACKTEST_DIR ?? "backtests");
const to = Math.floor(Date.now() / 1000);

async function main() {
for (const asset of assets) {
  const series = await fetchHourlySeries({ asset, to, days, apiKey: process.env.COINGECKO_PRO_API_KEY ?? "" });
  console.log(`\n${asset} (${series.coingeckoId}): ${series.points.length} hourly points, ${new Date(series.from * 1000).toISOString().slice(0, 10)} to ${new Date(series.to * 1000).toISOString().slice(0, 10)}`);
  console.log("setup                 trades  hit%   avg bps  total bps  worst  maxDD  sha256");
  for (const make of Object.values(SETUPS)) {
    const b = runBacktest(make(), series);
    await store.put(b);
    const m = b.result.metrics;
    console.log(
      `${b.result.setup.id.padEnd(22)}${String(m.trades).padStart(6)}  ${m.hitRatePct.toFixed(1).padStart(5)}  ${m.avgReturnBps.toFixed(1).padStart(7)}  ${String(m.totalReturnBps).padStart(9)}  ${String(m.worstBps).padStart(5)}  ${String(m.maxDrawdownBps).padStart(5)}  ${b.sha256.slice(0, 12)}`,
    );
  }
}
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
