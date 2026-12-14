import { PublicKey } from "@solana/web3.js";
import { NextRequest, NextResponse } from "next/server";
import { generateRoundTripReceipt } from "@skim/core";

export const dynamic = "force-dynamic";

function fmtUsd(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n >= 1000 ? 0 : 2,
  }).format(n);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates a crisp 1200x630 shareable SVG Round-Trip Receipt Card for X (Twitter)
 * with embedded SHA-256 + Ed25519 verification hash and mandatory CoinGecko API attribution.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ wallet: string }> }
) {
  const { wallet } = await context.params;
  try {
    new PublicKey(wallet);
  } catch {
    return new NextResponse("Invalid Solana wallet", { status: 400 });
  }

  const skimBps = Number(req.nextUrl.searchParams.get("skimBps") ?? 2500);
  const receipt = await generateRoundTripReceipt(wallet, {
    skimBps: Number.isFinite(skimBps) ? skimBps : 2500,
  });

  const shortWallet = `${wallet.slice(0, 6)}...${wallet.slice(-6)}`;
  const topRwa = receipt.counterfactuals[0];
  const secondRwa = receipt.counterfactuals[1];

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#07090D"/>
      <stop offset="100%" stop-color="#0E1420"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#10B981"/>
      <stop offset="100%" stop-color="#34D399"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect x="32" y="32" width="1136" height="566" rx="20" fill="#0B1019" stroke="#1F2937" stroke-width="2"/>
  
  <text x="72" y="96" fill="#10B981" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="22" font-weight="700" letter-spacing="3">SKIM PROTOCOL · VERIFIED ROUND-TRIP RECEIPT</text>
  <text x="1128" y="96" text-anchor="end" fill="#9CA3AF" font-family="ui-monospace, monospace" font-size="18">${escapeXml(shortWallet)}</text>

  <line x1="72" y1="124" x2="1128" y2="124" stroke="#1F2937" stroke-width="1"/>

  <text x="72" y="182" fill="#9CA3AF" font-family="system-ui, -apple-system, sans-serif" font-size="20" font-weight="600">PEAK GAINS GIVEN BACK (ROUND-TRIP TAX)</text>
  <text x="72" y="264" fill="#F87171" font-family="ui-monospace, monospace" font-size="82" font-weight="800">${escapeXml(fmtUsd(receipt.summary.totalRoundTripTaxUsd))}</text>
  <text x="72" y="308" fill="#D1D5DB" font-family="system-ui, sans-serif" font-size="22">
    Peak Unrealized: ${escapeXml(fmtUsd(receipt.summary.totalPeakUnrealizedGainsUsd))}  ·  Retained: ${escapeXml(fmtUsd(receipt.summary.totalRetainedGainsUsd))}  ·  Round-Trip Rate: ${receipt.summary.roundTripRatioPct}%
  </text>

  <rect x="72" y="346" width="510" height="154" rx="14" fill="#111827" stroke="#10B981" stroke-opacity="0.45"/>
  <text x="100" y="384" fill="#10B981" font-family="ui-monospace, monospace" font-size="16" font-weight="700">IF YOU AUTO-SKIMMED ${Math.round(receipt.skimBps / 100)}% INTO ${escapeXml(topRwa?.rwaSymbol ?? "GLDx")}</text>
  <text x="100" y="444" fill="#F9FAFB" font-family="ui-monospace, monospace" font-size="44" font-weight="800">${escapeXml(fmtUsd(topRwa?.currentValueUsd ?? 0))}</text>
  <text x="100" y="478" fill="#9CA3AF" font-family="ui-monospace, monospace" font-size="18">${topRwa?.estimatedUnitsOwned ?? 0} ${escapeXml(topRwa?.rwaSymbol ?? "GLDx")} locked on Solana Token-2022</text>

  <rect x="618" y="346" width="510" height="154" rx="14" fill="#111827" stroke="#374151"/>
  <text x="646" y="384" fill="#60A5FA" font-family="ui-monospace, monospace" font-size="16" font-weight="700">OR INTO ${escapeXml(secondRwa?.rwaSymbol ?? "NVDAx")} (TOKENIZED EQUITY)</text>
  <text x="646" y="444" fill="#F9FAFB" font-family="ui-monospace, monospace" font-size="44" font-weight="800">${escapeXml(fmtUsd(secondRwa?.currentValueUsd ?? 0))}</text>
  <text x="646" y="478" fill="#9CA3AF" font-family="ui-monospace, monospace" font-size="18">${secondRwa?.estimatedUnitsOwned ?? 0} ${escapeXml(secondRwa?.rwaSymbol ?? "NVDAx")} · 24/7 Perp-Protected</text>

  <line x1="72" y1="534" x2="1128" y2="534" stroke="#1F2937" stroke-width="1"/>
  <text x="72" y="568" fill="#6B7280" font-family="ui-monospace, monospace" font-size="15">SHA-256: ${escapeXml(receipt.evidenceDigest.slice(0, 20))}… · Ed25519: ${escapeXml(receipt.signatureHex.slice(0, 16))}…</text>
  <text x="1128" y="568" text-anchor="end" fill="#10B981" font-family="ui-monospace, monospace" font-size="16" font-weight="700">Data by CoinGecko API · Built on Solana</text>
</svg>`;

  return new NextResponse(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=60",
    },
  });
}
