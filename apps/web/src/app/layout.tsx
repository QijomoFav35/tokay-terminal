import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteHeader";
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
        <SiteHeader />
        <main className="mx-auto max-w-6xl px-5 py-8">{children}</main>
        <footer className="mx-auto max-w-6xl px-5">
          <div className="tk-footer">
            <span className="flex">
              <svg viewBox="0 0 20 18" width="15" height="14" fill="#6251aa" aria-hidden><path d="M3 1H20L17 5H0ZM0 7H17L20 11H3ZM3 13H20L17 17H0Z" /></svg>
              Calls and scores on <a className="underline" href="https://solana.com">Solana</a> · Price data by <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a> · <a className="underline" href="/connections">Connections</a>
            </span>
            <span>Arena calls are paper calls with no fees or slippage. Desk trades are built and checked here and signed by your own wallet; Tokay never holds keys or funds. Not investment advice.</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
