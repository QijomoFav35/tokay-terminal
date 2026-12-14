"use client";
import { useEffect, useRef, useState } from "react";

/** A market's CoinGecko icon, or its ticker monogram if there is none or it fails to load. */
export function TokenIcon({ symbol, src, size = 30, className = "" }: { symbol: string; src?: string | null; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // An image that failed before hydration never fires onError, so check on mount too.
  useEffect(() => {
    const el = img.current;
    if (el && el.complete && el.naturalWidth === 0) setFailed(true);
  }, [src]);
  const mono = symbol.replace(/x$/, "").slice(0, 4);
  const box = { width: size, height: size, minWidth: size };
  if (!src || failed)
    return (
      <span className={`tk-icon tk-icon-mono ${className}`} style={{ ...box, fontSize: Math.max(8, Math.round(size / 3)) }} aria-hidden>
        {mono}
      </span>
    );
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={img} className={`tk-icon ${className}`} src={src} alt="" width={size} height={size} loading="lazy" decoding="async" style={box} onError={() => setFailed(true)} />;
}
