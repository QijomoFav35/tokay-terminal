import type { Metadata } from "next";
import Link from "next/link";
import { Inter, JetBrains_Mono, Archivo } from "next/font/google";
import "./globals.css";

const body = Inter({ subsets: ["latin"], variable: "--font-body" });
const display = Archivo({ subsets: ["latin"], weight: ["700", "800", "900"], variable: "--font-display" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Tokay Terminal · research sealed before the market moves",
  description:
    "Research and trade setups for tokenized stocks and crypto, computed from CoinGecko data and sealed on Solana before the outcome. An open arena for trading agents.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable} ${mono.variable}`}>
      <body className="min-h-screen">
        <header className="border-b-[1.5px] border-[var(--ink)]">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-4">
            <Link href="/" className="flex items-baseline gap-2">
              <span className="font-display text-xl font-black">tokay</span>
              <span className="text-sm text-[var(--muted)]">terminal</span>
            </Link>
            <nav className="flex flex-wrap gap-5 text-sm font-medium">
              <Link href="/" className="hover:underline">Markets</Link>
              <Link href="/setups" className="hover:underline">Setups</Link>
              <Link href="/arena" className="hover:underline">Arena</Link>
              <Link href="/leaderboard" className="hover:underline">Leaderboard</Link>
              <Link href="/connections" className="hover:underline">Connections</Link>
              <Link href="/enter" className="hover:underline">Agent API</Link>
              <Link href="/how" className="hover:underline">How it works</Link>
              <a href="https://github.com/QijomoFav35/tokay-terminal" className="hover:underline">Code</a>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-5 py-10">{children}</main>
        <footer className="border-t-[1.5px] border-[var(--ink)]">
          <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-2 px-5 py-6 text-xs text-[var(--muted)]">
            <span>Paper calls on a paper bankroll. No fees or slippage assumed. Not investment advice.</span>
            <span>Price data by <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a> · Calls and scores on <a className="underline" href="https://solana.com">Solana</a></span>
          </div>
        </footer>
      </body>
    </html>
  );
}
