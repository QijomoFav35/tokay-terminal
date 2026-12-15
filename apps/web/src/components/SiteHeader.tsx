"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BrandLockup } from "./Brand";
import { HeaderWallet } from "./HeaderWallet";

type Item = { href: string; label: string; external?: boolean };
/** Shown in the bar on desktop. */
const MAIN: Item[] = [
  { href: "/trade", label: "Trade" },
  { href: "/insights", label: "Insights" },
  { href: "/agents", label: "Agents" },
  { href: "/portfolio", label: "Positions" },
];
/** In the "More" menu on desktop; everything is in the menu on phones. */
const MORE: Item[] = [
  { href: "/proof", label: "Proof" },
  { href: "/docs", label: "Docs" },
  { href: "/status", label: "Status" },
  { href: "https://github.com/QijomoFav35/tokay-terminal", label: "Source code", external: true },
];

const active = (href: string, path: string) => !href.startsWith("http") && path.startsWith(href);

/** Dark bar in Solana colours: brand left, main links, then the More menu and the wallet on the right. */
export function SiteHeader() {
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState<null | "more" | "menu">(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(null), [path]);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  const link = (i: Item, cls = "") => i.external
    ? <a key={i.href} href={i.href} className={cls} target="_blank" rel="noreferrer">{i.label}</a>
    : <Link key={i.href} href={i.href} className={`${cls} ${active(i.href, path) ? "on" : ""}`} aria-current={active(i.href, path) ? "page" : undefined}>{i.label}</Link>;
  const moreOn = MORE.some((i) => active(i.href, path));
  return (
    <header className="hd">
      <div className="hd-bar" ref={box}>
        <Link href="/" className="hd-brand" aria-label="Tokay home"><BrandLockup /></Link>
        <nav className="hd-nav" aria-label="Main">
          {MAIN.map((i) => link(i))}
          <div className="hd-more">
            <button className={moreOn ? "on" : ""} aria-expanded={open === "more"} aria-haspopup="menu" onClick={() => setOpen(open === "more" ? null : "more")}>
              More <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
            </button>
            {open === "more" && <div className="hd-pop" role="menu">{MORE.map((i) => link(i))}</div>}
          </div>
        </nav>
        <div className="hd-right">
          <span className="hd-devnet" title="Solana devnet, test USDC only">Devnet</span>
          <HeaderWallet />
          <button className="hd-burger" aria-label="Menu" aria-expanded={open === "menu"} onClick={() => setOpen(open === "menu" ? null : "menu")}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>{open === "menu" ? <path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" /> : <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.8" />}</svg>
          </button>
        </div>
        {open === "menu" && (
          <nav className="hd-drawer" aria-label="Menu">
            {[...MAIN, ...MORE].map((i) => link(i))}
            <p>Solana devnet · test USDC with no value</p>
          </nav>
        )}
      </div>
    </header>
  );
}
