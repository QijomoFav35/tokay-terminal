/**
 * Markets the terminal covers. Ids come from CoinGecko's xStocks ecosystem
 * category and coin list (checked Dec 14, 2026). "stock" instruments are
 * tokenized shares that trade 24/7 on Solana while the underlying exchange
 * keeps its own hours; "crypto" trades around the clock.
 */
export interface Market {
  symbol: string; // short display symbol, also the on-chain asset tag (<= 16 bytes)
  name: string;
  coingeckoId: string;
  kind: "stock" | "crypto";
  underlying?: string; // US ticker for stocks
}

export const MARKETS: Market[] = [
  { symbol: "NVDAx", name: "NVIDIA", coingeckoId: "nvidia-xstock", kind: "stock", underlying: "NVDA" },
  { symbol: "TSLAx", name: "Tesla", coingeckoId: "tesla-xstock", kind: "stock", underlying: "TSLA" },
  { symbol: "AAPLx", name: "Apple", coingeckoId: "apple-xstock", kind: "stock", underlying: "AAPL" },
  { symbol: "AMZNx", name: "Amazon", coingeckoId: "amazon-xstock", kind: "stock", underlying: "AMZN" },
  { symbol: "METAx", name: "Meta Platforms", coingeckoId: "meta-xstock", kind: "stock", underlying: "META" },
  { symbol: "GOOGLx", name: "Alphabet", coingeckoId: "alphabet-xstock", kind: "stock", underlying: "GOOGL" },
  { symbol: "AMDx", name: "AMD", coingeckoId: "amd-xstock", kind: "stock", underlying: "AMD" },
  { symbol: "COINx", name: "Coinbase", coingeckoId: "coinbase-xstock", kind: "stock", underlying: "COIN" },
  { symbol: "HOODx", name: "Robinhood", coingeckoId: "robinhood-xstock", kind: "stock", underlying: "HOOD" },
  { symbol: "CRCLx", name: "Circle", coingeckoId: "circle-xstock", kind: "stock", underlying: "CRCL" },
  { symbol: "MSTRx", name: "Strategy", coingeckoId: "microstrategy-xstock", kind: "stock", underlying: "MSTR" },
  { symbol: "SPYx", name: "S&P 500 ETF", coingeckoId: "sp500-xstock", kind: "stock", underlying: "SPY" },
  { symbol: "QQQx", name: "Nasdaq 100 ETF", coingeckoId: "nasdaq-xstock", kind: "stock", underlying: "QQQ" },
  { symbol: "GLDx", name: "Gold ETF", coingeckoId: "gold-xstock", kind: "stock", underlying: "GLD" },
  { symbol: "SOL", name: "Solana", coingeckoId: "solana", kind: "crypto" },
  { symbol: "BTC", name: "Bitcoin", coingeckoId: "bitcoin", kind: "crypto" },
  { symbol: "ETH", name: "Ethereum", coingeckoId: "ethereum", kind: "crypto" },
];

export const market = (symbol: string) => MARKETS.find((m) => m.symbol.toLowerCase() === symbol.toLowerCase());
