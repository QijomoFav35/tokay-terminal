import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "AgentRail | Autonomous Solana Execution Agent & Builder-Code Rail",
  description:
    "Autonomous Solana trading agent runtime and Hyperliquid-style Builder-Code execution rail powered by CoinGecko Analyst API, Token-2022 TLV decoding, Ed25519Program verification, and Jupiter v2.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-[#090A0C] text-[#F2F4F7] antialiased selection:bg-white/20 selection:text-white">
        {children}
      </body>
    </html>
  );
}
