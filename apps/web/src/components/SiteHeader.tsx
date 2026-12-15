"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLockup } from "./Brand";

type Item = { href: string; label: string; external?: boolean };
const NAV: Item[] = [
  { href: "/", label: "Screener" },
  { href: "/track-record", label: "Track record" },
  { href: "/enter", label: "Agent API" },
  { href: "https://github.com/QijomoFav35/tokay-terminal", label: "Code", external: true },
];

function isActive(href: string, path: string) {
  if (href === "/") return path === "/" || path.startsWith("/research");
  return path.startsWith(href);
}

/**
 * Site header in the approved design: white bar, exact brand lockup, emerald active tab.
 * Phones show the three primary links and a More menu for the rest.
 */
export function SiteHeader() {
  const path = usePathname() ?? "/";
  const link = (i: Item) =>
    i.external ? (
      <a key={i.href} href={i.href}>{i.label}</a>
    ) : (
      <Link key={i.href} href={i.href} className={isActive(i.href, path) ? "active" : ""} aria-current={isActive(i.href, path) ? "page" : undefined}>{i.label}</Link>
    );
  return (
    <header className="tk-header">
      <div className="tk-bar">
        <Link href="/" className="tk-brand-link" aria-label="Tokay home"><BrandLockup /></Link>
        <nav aria-label="Main" className="tk-nav">{NAV.map(link)}</nav>
        <Link href="/desk" className={`tk-trade ${path.startsWith("/desk") ? "active" : ""}`}>Trade</Link>
      </div>
    </header>
  );
}
