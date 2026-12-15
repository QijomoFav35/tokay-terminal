import { ImageResponse } from "next/og";
import type { PositionAccount } from "@tokay/options/chain";

export const CARD = { width: 1200, height: 630 };

/** Inter 500 and 800 as TTF for the card renderer (it cannot read woff2); fetched once, falls back to the default font. */
let fonts: Promise<{ name: string; data: ArrayBuffer; weight: 500 | 800 }[]> | null = null;
function loadFonts() {
  fonts ??= (async () => {
    const out: { name: string; data: ArrayBuffer; weight: 500 | 800 }[] = [];
    for (const w of [500, 800] as const) {
      const css = await fetch(`https://fonts.googleapis.com/css2?family=Inter:wght@${w}`, { headers: { "user-agent": "Mozilla/4.0" }, signal: AbortSignal.timeout(6_000) }).then((r) => r.text());
      const url = css.match(/src: url\((.+?)\) format\('(?:truetype|opentype)'\)/)?.[1];
      if (url) out.push({ name: "Inter", data: await fetch(url, { signal: AbortSignal.timeout(6_000) }).then((r) => r.arrayBuffer()), weight: w });
    }
    return out;
  })().catch(() => { fonts = null; return []; });
  return fonts;
}
async function opts() { const f = await loadFonts(); return f.length ? { ...CARD, fonts: f } : CARD; }
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MARK = "M1 6Q2 3 6 3H35L30 11H0Z M13 14H23L12 33H6Q3 33 5 29Z M25 14H33L24 29Q22 33 18 33H14Z";

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36">
      <defs><linearGradient id="g" x1="0" y1="36" x2="36" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#9945FF" /><stop offset="1" stopColor="#14F195" /></linearGradient></defs>
      <path d={MARK} fill="url(#g)" />
    </svg>
  );
}

export async function brandCard(title: string, sub: string) {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0d0f14", color: "#fff", padding: 72, fontFamily: "Inter" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 44, fontWeight: 800 }}><Mark size={64} />tokay</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ fontSize: 76, fontWeight: 800, letterSpacing: -2, lineHeight: 1.02 }}>{title}</div>
          <div style={{ fontSize: 32, color: "#a6adb8" }}>{sub}</div>
        </div>
        <div style={{ display: "flex", fontSize: 24, color: "#7d8593" }}>tokay-terminal.onrender.com · Solana devnet · test USDC</div>
      </div>
    ),
    await opts(),
  );
}

export async function positionCard(p: PositionAccount) {
  const stock = p.asset.replace(/x$/, "");
  const open = p.status === "open";
  const net = p.payoutUsdc - p.costUsdc;
  const pct = p.costUsdc > 0 ? (net / p.costUsdc) * 100 : 0;
  const win = !open && net > 0;
  const accent = open ? "#a78bfa" : win ? "#14F195" : "#ff6b7d";
  const head = open ? "Open" : p.status === "refunded" ? "Refunded" : win ? `+${usd(net)}` : `−${usd(Math.abs(net))}`;
  const sub = open
    ? `Paid ${usd(p.costUsdc)} · can pay up to ${usd(p.maxPayoutUsdc)}`
    : p.status === "refunded" ? `Premium of ${usd(p.costUsdc)} returned` : `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(0)}% · paid ${usd(p.costUsdc)}, got ${usd(p.payoutUsdc)}`;
  const when = new Date(p.expiry * 1000).toUTCString().slice(5, 22) + " UTC";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0d0f14", color: "#fff", padding: 64, fontFamily: "Inter" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 40, fontWeight: 800 }}><Mark size={56} />tokay</div>
          <div style={{ display: "flex", fontSize: 24, color: "#7d8593" }}>Solana devnet · test USDC</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", fontSize: 40, color: "#cfd5de", fontWeight: 700 }}>{stock} {p.strikeUsd} {p.side === "call" ? "Call ↑" : "Put ↓"}</div>
          <div style={{ display: "flex", fontSize: 132, fontWeight: 800, letterSpacing: -4, color: accent, lineHeight: 1 }}>{head}</div>
          <div style={{ display: "flex", fontSize: 32, color: "#a6adb8" }}>{sub}</div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 24, color: "#7d8593" }}>
          <div style={{ display: "flex" }}>{open ? "Settles" : "Settled"} {when}{!open && p.settlePriceUsd ? ` at $${p.settlePriceUsd.toFixed(2)}` : ""}</div>
          <div style={{ display: "flex" }}>Verified on chain</div>
        </div>
      </div>
    ),
    await opts(),
  );
}
