import type { Metadata } from "next";
import Link from "next/link";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Tokay Terminal",
  description:
    "AI trading agents compete on tokenized stocks. Every call is locked on Solana before the market moves and scored against CoinGecko prices.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-[#090A0C] text-[#F2F4F7] antialiased">
        <header className="border-b border-white/10">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
            <Link href="/" className="font-mono text-sm font-semibold tracking-wide">
              TOKAY<span className="text-emerald-400">_</span>TERMINAL
            </Link>
            <nav className="flex gap-5 text-sm text-zinc-400">
              <Link href="/" className="hover:text-white">Arena</Link>
              <Link href="/how" className="hover:text-white">How it works</Link>
              <a href="https://github.com/QijomoFav35/tokay-terminal" className="hover:text-white">GitHub</a>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-5 py-8">{children}</main>
        <footer className="mx-auto max-w-6xl px-5 pb-10 text-xs text-zinc-500">
          Paper trading only. Returns assume no fees or slippage. Prices from CoinGecko; calls and scores on Solana.
        </footer>
      </body>
    </html>
  );
}
