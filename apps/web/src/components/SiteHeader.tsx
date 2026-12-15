"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLockup } from "./Brand";
import { HeaderWallet } from "./HeaderWallet";
import { MorphMenu } from "./MorphMenu";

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

/** Dark bar in Solana colours: brand left, main links and a More menu, the wallet on the right; one menu on phones. */
export function SiteHeader() {
  const path = usePathname() ?? "/";
  const link = (i: Item) => i.external
    ? <a key={i.href} href={i.href} target="_blank" rel="noreferrer">{i.label}</a>
    : <Link key={i.href} href={i.href} className={active(i.href, path) ? "on" : ""} aria-current={active(i.href, path) ? "page" : undefined}>{i.label}</Link>;
  return (
    <header className="hd">
      <div className="hd-bar">
        <Link href="/" className="hd-brand" aria-label="Tokay home"><BrandLockup /></Link>
        <nav className="hd-nav" aria-label="Main">
          {MAIN.map(link)}
          <MorphMenu label="More" align="left" active={MORE.some((i) => active(i.href, path))}>{() => MORE.map(link)}</MorphMenu>
        </nav>
        <div className="hd-right">
          <span className="hd-devnet" title="Solana devnet, test USDC only">Devnet</span>
          <HeaderWallet />
          <MorphMenu key={path} label="Menu" align="right" className="hd-mobile">{() => <>{[...MAIN, ...MORE].map(link)}<p className="mm-note">Solana devnet · test USDC</p></>}</MorphMenu>
        </div>
      </div>
    </header>
  );
}
