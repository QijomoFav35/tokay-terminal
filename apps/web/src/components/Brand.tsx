import { useId } from "react";

/**
 * The Tokay mark and wordmark, geometry exactly as in the approved design
 * (design/trade-desk @ d3b7d4e): one path, 33x34 on a 36x36 viewBox, "tokay" in
 * Inter 780 at 27px, -1.6px tracking, 7px gap. Do not redraw or rescale it.
 * Colour: Solana's purple-to-green gradient (Dec 15, 2026), purple at the bottom left.
 */
export const BRAND_GREEN = "#008464";
export const BRAND_GRADIENT = ["#9945FF", "#14F195"] as const;
export const BRAND_PATH = "M1 6Q2 3 6 3H35L30 11H0Z M13 14H23L12 33H6Q3 33 5 29Z M25 14H33L24 29Q22 33 18 33H14Z";

export function BrandMark({ width = 33, height = 34, title }: { width?: number; height?: number; title?: string }) {
  const gid = `tk-grad-${useId().replace(/:/g, "")}`;
  return (
    <svg width={width} height={height} viewBox="0 0 36 36" fill={`url(#${gid})`} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title} style={{ display: "block", flexShrink: 0 }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="36" x2="36" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={BRAND_GRADIENT[0]} />
          <stop offset="1" stopColor={BRAND_GRADIENT[1]} />
        </linearGradient>
      </defs>
      <path d={BRAND_PATH} />
    </svg>
  );
}

export function BrandLockup() {
  return (
    <span className="tk-brand">
      <BrandMark />
      tokay
    </span>
  );
}
