import type { Metadata } from "next";
import { SkimTerminal } from "@/components/SkimTerminal";

interface PageProps {
  params: Promise<{ wallet: string }>;
  searchParams: Promise<{ skimBps?: string }>;
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { wallet } = await params;
  const sp = await searchParams;
  const skimBps = sp.skimBps ?? "2500";
  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"
  ).replace(/\/$/, "");
  const short = `${wallet.slice(0, 5)}...${wallet.slice(-5)}`;
  const ogImage = `${baseUrl}/api/og/receipt/${encodeURIComponent(wallet)}/png?skimBps=${encodeURIComponent(skimBps)}`;

  return {
    title: `SKIM Round-Trip Receipt · ${short}`,
    description:
      "Cryptographically verified Solana FIFO + wick-filtered MFE Round-Trip Tax & Token-2022 RWA counterfactual vault. Data by CoinGecko API.",
    openGraph: {
      title: `SKIM Verified Round-Trip Receipt (${short})`,
      description:
        "See how much Solana profit was round-tripped vs. locked into 24/7 Token-2022 Gold & Equities. Data by CoinGecko API.",
      images: [{ url: ogImage, width: 1200, height: 630 }],
    },
    twitter: {
      card: "summary_large_image",
      title: `SKIM Verified Round-Trip Receipt (${short})`,
      description:
        "Audit your Solana Round-Trip Tax & lock green bags into 24/7 Token-2022 RWAs. Data by CoinGecko API.",
      images: [ogImage],
    },
  };
}

export default async function WalletReceiptPage({ params }: PageProps) {
  const { wallet } = await params;
  return <SkimTerminal initialWallet={wallet} />;
}
