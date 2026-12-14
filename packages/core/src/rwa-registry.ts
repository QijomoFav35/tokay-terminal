import type { SolanaRwaAsset } from "./types.js";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

export const STABLE_OR_SOL_MINTS = new Set<string>([
  "11111111111111111111111111111111", // Native SOL in CoinGecko Wallet Balances API
  SOL_MINT,
  USDC_MINT,
  USDT_MINT,
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // jitoSOL
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
]);

/**
 * Verified Solana Mainnet Tokenized Real-World Assets (RWAs).
 * Backed xStocks use SPL Token-2022 with ScaledUiAmount extensions for corporate actions / splits.
 * Physical Gold tokens (GOLD / XAUt0) trade 24/7 across Raydium, Orca, Meteora & Jupiter.
 */
export const SOLANA_RWA_ASSETS: SolanaRwaAsset[] = [
  {
    id: "gold-gldx",
    symbol: "GLDx",
    underlyingSymbol: "GLD",
    name: "SPDR Gold ETF xStock",
    issuer: "Backed Finance (xStocks)",
    category: "commodity",
    mint: "Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re",
    decimals: 8,
    program: "token-2022",
    coingeckoRwaIds: ["gold", "spdr-gold-shares", "gld", "xau"],
    coingeckoCoinId: "tether-gold",
    defaultTargetWeight: 0.4,
    description: "24/7 Solana Token-2022 Gold ETF exposure with deep Raydium/Orca liquidity.",
  },
  {
    id: "nvda-nvdax",
    symbol: "NVDAx",
    underlyingSymbol: "NVDA",
    name: "NVIDIA xStock",
    issuer: "Backed Finance (xStocks)",
    category: "equity",
    mint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
    decimals: 8,
    program: "token-2022",
    coingeckoRwaIds: ["nvidia", "nvda", "nvidia-corp", "nvidia-xstock"],
    defaultTargetWeight: 0.3,
    description: "1:1 backed NVIDIA equity on Solana Token-2022 with ScaledUiAmount split support.",
  },
  {
    id: "tsla-tslax",
    symbol: "TSLAx",
    underlyingSymbol: "TSLA",
    name: "Tesla xStock",
    issuer: "Backed Finance (xStocks)",
    category: "equity",
    mint: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB",
    decimals: 8,
    program: "token-2022",
    coingeckoRwaIds: ["tesla", "tsla", "tesla-inc", "tesla-xstock"],
    defaultTargetWeight: 0.15,
    description: "24/7 Tesla tokenized equity on Solana with high weekend stock-perp discovery.",
  },
  {
    id: "aapl-aaplx",
    symbol: "AAPLx",
    underlyingSymbol: "AAPL",
    name: "Apple xStock",
    issuer: "Backed Finance (xStocks)",
    category: "equity",
    mint: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
    decimals: 8,
    program: "token-2022",
    coingeckoRwaIds: ["apple", "aapl", "apple-inc", "apple-xstock"],
    defaultTargetWeight: 0.15,
    description: "1:1 backed Apple equity on Solana Token-2022 settled atomically via Jupiter.",
  },
  {
    id: "gold-xaut",
    symbol: "XAUt0",
    underlyingSymbol: "XAU",
    name: "Tether Gold (Solana)",
    issuer: "Tether / USDT0",
    category: "commodity",
    mint: "AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P",
    decimals: 6,
    program: "spl-token",
    coingeckoRwaIds: ["gold", "xau", "tether-gold"],
    coingeckoCoinId: "tether-gold",
    description: "1 troy ounce physical Swiss-vaulted gold natively tradable on Solana.",
  },
  {
    id: "gold-oro",
    symbol: "GOLD",
    underlyingSymbol: "XAU",
    name: "ORO Physical Gold",
    issuer: "ORO / Brink's",
    category: "commodity",
    mint: "GoLDppdjB1vDTPSGxyMJFqdnj134yH6Prg9eqsGDiw6A",
    decimals: 6,
    program: "spl-token",
    coingeckoRwaIds: ["gold", "xau"],
    coingeckoCoinId: "pax-gold",
    description: "Solana-native physical gold token backed by Brink's vaulted bullion.",
  },
];

export const RWA_MINTS_SET = new Set<string>(
  SOLANA_RWA_ASSETS.map((a) => a.mint)
);

export function getRwaAssetByIdOrSymbol(query: string): SolanaRwaAsset | undefined {
  const q = query.trim().toLowerCase();
  return SOLANA_RWA_ASSETS.find(
    (a) =>
      a.id.toLowerCase() === q ||
      a.symbol.toLowerCase() === q ||
      a.underlyingSymbol.toLowerCase() === q ||
      a.mint.toLowerCase() === q ||
      a.coingeckoRwaIds.some((id) => id.toLowerCase() === q)
  );
}

export function getDefaultRwaAsset(): SolanaRwaAsset {
  return SOLANA_RWA_ASSETS[0]; // GLDx
}
