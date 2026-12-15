"use client";
import { useEffect, useRef, useState } from "react";
import type React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLockup } from "./Brand";

type Item = { href: string; label: string; color?: string; external?: boolean };
/** Markets by asset class, each with its own color. */
const MARKETS_NAV: Item[] = [
  { href: "/stocks", label: "Stocks & indices", color: "var(--stocks)" },
  { href: "/crypto", label: "Crypto", color: "var(--crypto)" },
  { href: "/commodities", label: "Commodities", color: "var(--commod)" },
  { href: "/stablecoins", label: "Stablecoins", color: "var(--stable)" },
  { href: "/around-the-clock", label: "24/7 trading" },
  { href: "/markets", label: "All markets" },
];
const MORE: Item[] = [
  { href: "/track-record", label: "Track record" },
  { href: "/arena", label: "Agents" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/setups", label: "Sealed setups" },
  { href: "/enter", label: "Agent API" },
  { href: "/how", label: "How it works" },
  { href: "https://github.com/QijomoFav35/tokay-terminal", label: "Code", external: true },
];
function isActive(href: string, path: string) {
  if (href === "/markets") return path.startsWith("/markets") || path.startsWith("/research");
  if (href === "/arena") return path.startsWith("/arena") || path.startsWith("/call") || path.startsWith("/agent") || path.startsWith("/replay");
  return path.startsWith(href);
}

/**
 * Site header in the approved design: white bar, exact brand lockup, emerald active tab.
 * Phones show the three primary links and a More menu for the rest.
 */
export function SiteHeader() {
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const link = (i: Item, cls = "") =>
    i.external ? (
      <a key={i.href} href={i.href} className={cls}>{i.label}</a>
    ) : (
      <Link key={i.href} href={i.href} className={`${cls} ${isActive(i.href, path) ? "active" : ""}`} aria-current={isActive(i.href, path) ? "page" : undefined}
        style={i.color ? ({ "--dot": i.color } as React.CSSProperties) : undefined}>
        {i.color && <i className="tk-dot" aria-hidden />}
        {i.label}
      </Link>
    );

  return (
    <header className="tk-header">
      <div className="tk-bar">
        <Link href="/" className="tk-brand-link" aria-label="Tokay home">
          <BrandLockup />
        </Link>
        <nav aria-label="Markets" className="tk-cats">
          {MARKETS_NAV.map((i) => link(i))}
        </nav>
        <div className="tk-right">
          <button ref={button} type="button" className="tk-more" aria-expanded={open} aria-controls="tk-more-menu" onClick={() => setOpen((x) => !x)}>
            More <span aria-hidden>{open ? "▴" : "▾"}</span>
          </button>
          <Link href="/desk" className={`tk-trade ${path.startsWith("/desk") ? "active" : ""}`}>Trade</Link>
        </div>
      </div>
      {open && (
        <div id="tk-more-menu" ref={menu} className="tk-more-menu" role="menu" aria-label="More pages">
          {MORE.map((i) => (
            <span role="none" key={i.href}>{link(i)}</span>
          ))}
        </div>
      )}
    </header>
  );
}
