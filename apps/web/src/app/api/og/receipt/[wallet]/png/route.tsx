import { PublicKey } from "@solana/web3.js";
import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { generateRoundTripReceipt } from "@skim/core";

export const dynamic = "force-dynamic";

function fmtUsd(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n >= 1000 ? 0 : 2,
  }).format(n);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ wallet: string }> }
) {
  const { wallet } = await context.params;
  try {
    new PublicKey(wallet);
  } catch {
    return new Response("Invalid Solana wallet", { status: 400 });
  }

  const skimBps = Number(req.nextUrl.searchParams.get("skimBps") ?? 2500);
  const receipt = await generateRoundTripReceipt(wallet, {
    skimBps: Number.isFinite(skimBps) ? skimBps : 2500,
  });

  const shortWallet = `${wallet.slice(0, 6)}...${wallet.slice(-6)}`;
  const topRwa = receipt.counterfactuals[0];
  const secondRwa = receipt.counterfactuals[1];

  const skimPctLabel = `${Math.round(receipt.skimBps / 100)}%`;
  const summaryLine = `Peak ${fmtUsd(receipt.summary.totalPeakUnrealizedGainsUsd)}   Retained ${fmtUsd(receipt.summary.totalRetainedGainsUsd)}   Round-trip rate ${receipt.summary.roundTripRatioPct}%`;
  const topTitle = `Skim ${skimPctLabel} into ${topRwa?.rwaSymbol ?? "GLDx"}`;
  const topSub = `${topRwa?.estimatedUnitsOwned ?? 0} ${topRwa?.rwaSymbol ?? "GLDx"} on Solana Token-2022`;
  const secondTitle = `Or into ${secondRwa?.rwaSymbol ?? "NVDAx"}`;
  const secondSub = `${secondRwa?.estimatedUnitsOwned ?? 0} ${secondRwa?.rwaSymbol ?? "NVDAx"} on Solana Token-2022`;
  const proofLine = `SHA-256 ${receipt.evidenceDigest.slice(0, 18)}...  Ed25519 ${receipt.signatureHex.slice(0, 14)}...`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#090A0C",
          padding: "40px",
          color: "#F2F4F7",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            borderRadius: "16px",
            border: "1px solid #232730",
            backgroundColor: "#111317",
            padding: "40px 48px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              borderBottom: "1px solid #1E222A",
              paddingBottom: "20px",
            }}
          >
            <div style={{ display: "flex", fontSize: "22px", fontWeight: 600, color: "#FFFFFF" }}>
              Skim Round-Trip Audit
            </div>
            <div style={{ display: "flex", color: "#9CA3AF", fontSize: "18px" }}>
              {shortWallet}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ display: "flex", color: "#9CA3AF", fontSize: "18px" }}>
              Unrealized peak gains given back
            </div>
            <div
              style={{
                display: "flex",
                color: "#F87171",
                fontSize: "76px",
                fontWeight: 700,
                lineHeight: 1,
              }}
            >
              {fmtUsd(receipt.summary.totalRoundTripTaxUsd)}
            </div>
            <div style={{ display: "flex", color: "#A1A1AA", fontSize: "19px" }}>
              {summaryLine}
            </div>
          </div>

          <div style={{ display: "flex", gap: "24px" }}>
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                borderRadius: "12px",
                backgroundColor: "#0B0D10",
                border: "1px solid #232730",
                padding: "22px 26px",
                gap: "8px",
              }}
            >
              <div style={{ display: "flex", color: "#A1A1AA", fontSize: "16px" }}>
                {topTitle}
              </div>
              <div style={{ display: "flex", color: "#FFFFFF", fontSize: "40px", fontWeight: 700 }}>
                {fmtUsd(topRwa?.currentValueUsd ?? 0)}
              </div>
              <div style={{ display: "flex", color: "#71717A", fontSize: "16px" }}>
                {topSub}
              </div>
            </div>

            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                borderRadius: "12px",
                backgroundColor: "#0B0D10",
                border: "1px solid #232730",
                padding: "22px 26px",
                gap: "8px",
              }}
            >
              <div style={{ display: "flex", color: "#A1A1AA", fontSize: "16px" }}>
                {secondTitle}
              </div>
              <div style={{ display: "flex", color: "#FFFFFF", fontSize: "40px", fontWeight: 700 }}>
                {fmtUsd(secondRwa?.currentValueUsd ?? 0)}
              </div>
              <div style={{ display: "flex", color: "#71717A", fontSize: "16px" }}>
                {secondSub}
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              borderTop: "1px solid #1E222A",
              paddingTop: "16px",
              fontSize: "15px",
            }}
          >
            <div style={{ display: "flex", color: "#71717A" }}>{proofLine}</div>
            <div style={{ display: "flex", color: "#D4D4D8", fontWeight: 600 }}>
              Data by CoinGecko API
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630 }
  );
}
