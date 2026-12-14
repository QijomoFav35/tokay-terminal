"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLockup } from "./Brand";

const NAV: [string, string][] = [
  ["/desk", "Trade desk"],
  ["/", "Markets"],
  ["/setups", "Setups"],
  ["/arena", "Arena"],
  ["/leaderboard", "Leaderboard"],
  ["/connections", "Connections"],
  ["/enter", "Agent API"],
  ["/how", "How it works"],
];

/** Site header in the approved design's style: white bar, brand lockup, emerald active tab. */
export function SiteHeader() {
  const path = usePathname() ?? "/";
  const active = (href: string) => (href === "/" ? path === "/" || path.startsWith("/research") : path.startsWith(href) || (href === "/arena" && (path.startsWith("/call") || path.startsWith("/agent"))));
  return (
    <header className="tk-header">
      <Link href="/" className="tk-brand-link" aria-label="Tokay home">
        <BrandLockup />
      </Link>
      <nav aria-label="Main">
        {NAV.map(([href, label]) => (
          <Link key={href} href={href} className={active(href) ? "active" : ""} aria-current={active(href) ? "page" : undefined}>
            {label}
          </Link>
        ))}
        <a href="https://github.com/QijomoFav35/tokay-terminal">Code</a>
      </nav>
    </header>
  );
}
