import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteHeader";
import { DevnetWallet } from "@/components/DevnetWallet";
import { Geist, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "./header.css";

const body = Geist({ subsets: ["latin"], variable: "--font-body" });
const display = Geist({ subsets: ["latin"], variable: "--font-display" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  metadataBase: new URL("https://tokay-terminal.onrender.com"),
  openGraph: { siteName: "Tokay", type: "website" },
  twitter: { card: "summary_large_image" },
  title: "Tokay · options on the real share price",
  description:
    "Calls and puts on NVIDIA, Tesla and nine more stocks, 24/7 on Solana devnet. The most you can lose is what you pay. Every contract settles on the real share price.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable} ${mono.variable}`}>
      <body className="min-h-screen">
        <DevnetWallet>
          <SiteHeader />
        <main className="mx-auto max-w-6xl px-5 py-8">{children}</main>
        </DevnetWallet>
        <footer className="mx-auto max-w-6xl px-5">
          <div className="tk-footer">
            <span className="flex">
              <svg viewBox="0 0 20 18" width="15" height="14" fill="#6251aa" aria-hidden><path d="M3 1H20L17 5H0ZM0 7H17L20 11H3ZM3 13H20L17 17H0Z" /></svg>
              <span>Contracts on <a className="underline" href="https://solana.com">Solana</a> devnet. Market data by <a className="underline" href="https://www.coingecko.com/en/api">CoinGecko</a> and Hyperliquid. <a className="underline" href="/#judges">For judges</a>. <a className="underline" href="/status">Status</a>.</span>
            </span>
            <span>Devnet only: test USDC with no value. Every purchase is signed by your own wallet; Tokay never holds your keys. Not investment advice.</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
