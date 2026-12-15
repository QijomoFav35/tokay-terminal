import Link from "next/link";
import type { Metadata } from "next";
import { onePosition } from "@/lib/options-server";
import { ShareButtons } from "./ShareButtons";
import "../../options.css";

export const dynamic = "force-dynamic";

const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const p = await onePosition((await params).address).catch(() => null);
  if (!p) return { title: "Tokay" };
  const t = `${p.asset.replace(/x$/, "")} ${p.strikeUsd} ${p.side} on Tokay`;
  const d = p.status === "open" ? `Paid ${usd(p.costUsdc)}, can pay up to ${usd(p.maxPayoutUsdc)}.` : `Paid ${usd(p.costUsdc)}, got ${usd(p.payoutUsdc)}.`;
  return { title: t, description: d, openGraph: { title: t, description: d }, twitter: { card: "summary_large_image", title: t, description: d } };
}

export default async function Share({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const p = await onePosition(address).catch(() => null);
  if (!p) return <div className="op-wrap"><h1>Contract not found</h1><p className="op-muted">That address is not a Tokay contract on devnet. <Link className="underline" href="/trade">Open the ticket</Link>.</p></div>;
  const stock = p.asset.replace(/x$/, "");
  const net = p.payoutUsdc - p.costUsdc;
  const text = p.status === "open"
    ? `I bought a ${stock} ${p.strikeUsd} ${p.side} on Tokay for ${usd(p.costUsdc)}. Most I can lose is what I paid.`
    : `My ${stock} ${p.strikeUsd} ${p.side} on Tokay settled: paid ${usd(p.costUsdc)}, got ${usd(p.payoutUsdc)} (${net >= 0 ? "+" : "−"}${usd(Math.abs(net))}).`;
  return (
    <div className="op-wrap" style={{ maxWidth: 760 }}>
      <h1 style={{ fontSize: 30, letterSpacing: "-0.02em", margin: 0 }}>{stock} {p.strikeUsd} {p.side === "call" ? "Call ↑" : "Put ↓"}</h1>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/share/${address}/opengraph-image`} alt={text} width={1200} height={630} style={{ width: "100%", height: "auto", borderRadius: 16, border: "1px solid var(--line)" }} />
      <ShareButtons text={text} />
      <p className="op-small op-muted">Read from chain: <a className="underline" href={`https://explorer.solana.com/address/${address}?cluster=devnet`} target="_blank" rel="noreferrer">{address.slice(0, 6)}…{address.slice(-4)}</a> · Devnet, test USDC. <Link className="underline" href="/trade">Trade on Tokay</Link></p>
    </div>
  );
}
