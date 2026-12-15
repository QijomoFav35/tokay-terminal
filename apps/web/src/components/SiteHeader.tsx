"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLockup } from "./Brand";

type Item = { href: string; label: string; short?: string; external?: boolean };
const NAV: Item[] = [
  { href: "/trade", label: "Trade" },
  { href: "/agents", label: "Agents" },
  { href: "/portfolio", label: "Positions", short: "Yours" },
  { href: "/proof", label: "How it's tested", short: "Proof" },
  { href: "https://github.com/QijomoFav35/tokay-terminal", label: "Code", external: true },
];

function isActive(href: string, path: string) {
  return path.startsWith(href);
}

/**
 * Site header in the approved design: white bar, exact brand lockup, emerald active tab.
 * Devnet badge on the right: every trade here uses test USDC.
 */
export function SiteHeader() {
  const path = usePathname() ?? "/";
  const link = (i: Item) =>
    i.external ? (
      <a key={i.href} href={i.href}>{i.label}</a>
    ) : (
      <Link key={i.href} href={i.href} className={isActive(i.href, path) ? "active" : ""} aria-current={isActive(i.href, path) ? "page" : undefined}>
        {i.short ? <><span className="tk-long">{i.label}</span><span className="tk-short">{i.short}</span></> : i.label}
      </Link>
    );
  return (
    <header className="tk-header">
      <div className="tk-bar">
        <Link href="/" className="tk-brand-link" aria-label="Tokay home"><BrandLockup /></Link>
        <nav aria-label="Main" className="tk-nav">{NAV.map(link)}</nav>
        <span className="tk-devnet" title="Solana devnet, test USDC only">Devnet</span>
        <Link href="/trade" className={`tk-trade ${path.startsWith("/trade") ? "active" : ""}`}>Start trading</Link>
      </div>
    </header>
  );
}
