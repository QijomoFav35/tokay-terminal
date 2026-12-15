"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PayoffChart } from "@/components/PayoffChart";
import { TokenIcon } from "@/components/TokenIcon";
import { explorer } from "@/lib/explorer";
import { LiveFeed } from "@/components/LiveFeed";
import { PoolStrip } from "@/components/PoolStrip";
import { PriceChart } from "@/components/PriceChart";
import { Tick } from "@/components/Tick";
import { MyPositions } from "@/components/MyPositions";
import { quote as model } from "@tokay/options";
import { Activity, ArrowUpRight, BarChart3, Gift, Keyboard, Link2, Moon } from "lucide-react";

type Side = "call" | "put";
type Expiry = "1h" | "1d";
interface Market { symbol: string; name: string; underlying: string; spot: { usd: number; sources: { venue: string; usd: number }[] } | null }
interface Contract {
  side: Side; strike: number; width: number; expiryKind: Expiry; expiry: number; size: number; spot: number; vol: number;
  quotedVol: number; premium: number; fee: number; totalCost: number; maxPayout: number; breakeven: number; probItm: number; error?: string;
}
interface Chain { symbol: string; spot: { usd: number; sources: { venue: string; usd: number }[] }; strikes: number[]; contracts: Contract[] }

const usd = (v: number, dp = 2) => `$${v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
const MINT_ADDRESS = "2Hr3RiBMnEpbQQWxJFEkTxoF3jSLda6bYHBhyYHMFm3V";

function untilText(t: number, now: number) {
  const s = Math.max(0, t - now);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function TradeClient() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, connected } = useWallet();
  const { setVisible } = useWalletModal();
  const [markets, setMarkets] = useState<Market[]>([]);
  const [symbol, setSymbol] = useState("NVDAx");
  const [side, setSide] = useState<Side>("call");
  const [expiry, setExpiry] = useState<Expiry>("1d");
  const [size, setSize] = useState(1);
  const [bought, setBought] = useState(0);
  const [copied, setCopied] = useState(false);
  const [help, setHelp] = useState(false);
  const [view, setView] = useState<"payoff" | "price">("payoff");
  const [strike, setStrike] = useState<number | null>(null);
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const [perps, setPerps] = useState<{ symbol: string; venues: { venue: string; openInterestUsd: number; funding: number }[] } | null>(null);
  const [spotMint, setSpotMint] = useState<{ symbol: string; mint: string } | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [busy, setBusy] = useState<null | "faucet" | "buy">(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string; tx?: string } | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  // Deep links from /insights: /trade?symbol=NVDAx&side=call&strike=124&expiry=1d
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const s = q.get("symbol"), sd = q.get("side"), k = Number(q.get("strike")), e = q.get("expiry");
    if (s && /^[A-Z]{2,6}x$/.test(s)) setSymbol(s);
    if (sd === "call" || sd === "put") setSide(sd);
    if (e === "1h" || e === "1d") setExpiry(e);
    if (k > 0) setStrike(k);
  }, []);

  useEffect(() => { const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15_000); return () => clearInterval(t); }, []);

  useEffect(() => {
    const load = () => fetch("/api/options/markets").then((r) => r.json()).then((j) => { if (j.markets) setMarkets(j.markets); }).catch(() => {});
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, []);

  const loadChain = useCallback(() => {
    setReloading(true);
    fetch(`/api/options/chain?symbol=${symbol}&size=${size}`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) { setChainError(j.error ?? "Prices are unavailable right now."); return; }
      setChainError(null);
      setChain(j);
      setStrike((k) => (k !== null && j.strikes.includes(k) ? k : j.strikes[Math.floor(j.strikes.length / 2)]));
    }).catch(() => setChainError("Prices are unavailable right now.")).finally(() => setReloading(false));
  }, [symbol, size]);

  // Clear the chain only when the stock changes; a size change keeps the old rows (dimmed) until new ones arrive.
  useEffect(() => { setChain((c) => (c && c.symbol === symbol ? c : null)); loadChain(); const t = setInterval(loadChain, 20_000); return () => clearInterval(t); }, [loadChain]);

  useEffect(() => {
    let live = true;
    fetch(`/api/options/perps?symbol=${symbol}`).then((r) => r.json()).then((j) => { if (live && j.venues) setPerps({ symbol, venues: j.venues }); }).catch(() => {});
    fetch(`/api/options/spot?symbol=${symbol}`).then((r) => r.json()).then((j) => { if (live) setSpotMint(j.mint ? { symbol, mint: j.mint } : null); }).catch(() => {});
    return () => { live = false; };
  }, [symbol]);

  const loadBalance = useCallback(async () => {
    if (!publicKey) { setBalance(null); return; }
    // Balance by owner and mint: no account-address maths, so the transaction code loads only when buying.
    const { PublicKey } = await import("@solana/web3.js");
    const r = await connection.getParsedTokenAccountsByOwner(publicKey, { mint: new PublicKey(MINT_ADDRESS) }).catch(() => null);
    setBalance(r ? r.value.reduce((a, x) => a + Number(x.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0) : 0);
  }, [publicKey, connection]);
  useEffect(() => { loadBalance(); }, [loadBalance]);

  const contract = useMemo(
    () => chain?.contracts.find((c) => !c.error && c.side === side && c.expiryKind === expiry && c.strike === strike) ?? null,
    [chain, side, expiry, strike],
  );
  const market = markets.find((m) => m.symbol === symbol);

  async function getTestUsdc() {
    if (!publicKey) return setVisible(true);
    setBusy("faucet"); setNotice(null);
    try {
      const r = await fetch("/api/options/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: publicKey.toBase58() }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setNotice({ kind: "ok", text: `${j.usdc.toLocaleString()} test USDC sent to your wallet.`, tx: j.signature });
      await loadBalance();
    } catch (e) { setNotice({ kind: "err", text: e instanceof Error ? e.message : "The faucet is unavailable." }); }
    finally { setBusy(null); }
  }

  async function buy() {
    if (!publicKey || !signTransaction) return setVisible(true);
    if (!contract) return;
    setBusy("buy"); setNotice(null);
    try {
      const r = await fetch("/api/options/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol, side, strike, expiry, size, buyer: publicKey.toBase58() }) });
      const q = await r.json();
      if (!r.ok) throw new Error(q.error);
      const [{ Transaction, PublicKey }, { Buffer }, { ata, buyIx, createAtaIx, ed25519Ix }] = await Promise.all([import("@solana/web3.js"), import("buffer"), import("@tokay/options/chain")]);
      const MINT = new PublicKey(MINT_ADDRESS);
      const signed = { message: Buffer.from(q.signed.message, "base64"), signature: Buffer.from(q.signed.signature, "base64"), signer: Buffer.from(q.signed.signer, "base64") };
      const tx = new Transaction().add(createAtaIx(publicKey, publicKey, MINT), ed25519Ix(signed), buyIx({ buyer: publicKey, buyerToken: ata(publicKey, MINT), quoteId: BigInt(q.quoteId) }));
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
      tx.feePayer = publicKey; tx.recentBlockhash = blockhash;
      const signedTx = await signTransaction(tx);
      const sig = await connection.sendRawTransaction(signedTx.serialize());
      await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      setBought((n) => n + 1);
      setNotice({ kind: "ok", text: `Bought ${size} ${symbol.replace(/x$/, "")} ${side}${size > 1 ? "s" : ""}. It settles ${new Date(q.quote.expiry * 1000).toUTCString().replace(":00 GMT", " UTC")}.`, tx: sig });
      await loadBalance();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setNotice({ kind: "err", text: /insufficient|0x1\b/i.test(msg) ? "Not enough test USDC or devnet SOL. Get test USDC first." : /rejected|declined/i.test(msg) ? "You declined in your wallet. Nothing was sent." : msg.slice(0, 220) });
    } finally { setBusy(null); }
  }

  // Greeks from the model without markup: delta per $1 move, theta per hour if the price stands still.
  const greeks = useMemo(() => {
    if (!contract || !chain) return null;
    const hrs = (contract.expiry - now) / 3600;
    if (hrs <= 0.05) return null;
    const raw = { volFloor: 0, volMarkup: 0, feeRate: 0, minFee: 0 };
    const f = (s: number, h: number) => model({ side: contract.side, spot: s, strike: contract.strike, width: contract.width, hoursToExpiry: h, vol: contract.vol, size }, raw).premium;
    const S = chain.spot.usd, dS = S * 0.001;
    const delta = (f(S + dS, hrs) - f(S - dS, hrs)) / (2 * dS);
    const theta = hrs > 1.05 ? f(S, hrs - 1) - f(S, hrs) : null;
    return { delta, theta };
  }, [contract, chain, now, size]);

  // US regular session: 9:30 to 16:00 New York time, Monday to Friday (holidays not counted).
  const session = useMemo(() => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(now * 1000)).map((x) => [x.type, x.value]));
    const mins = Number(p.hour) * 60 + Number(p.minute);
    return !["Sat", "Sun"].includes(p.weekday) && mins >= 570 && mins < 960;
  }, [now]);

  // Keyboard: C/P side, H/D expiry, ←/→ strike, 1-4 size, Enter buy (your wallet still asks), ? help.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) return;
      const k = e.key.toLowerCase();
      const strikes = chain?.strikes ?? [];
      const i = strike === null ? -1 : strikes.indexOf(strike);
      if (k === "c") setSide("call");
      else if (k === "p") setSide("put");
      else if (k === "h") setExpiry("1h");
      else if (k === "d") setExpiry("1d");
      else if (k === "arrowleft" && i > 0) setStrike(strikes[i - 1]);
      else if (k === "arrowright" && i >= 0 && i < strikes.length - 1) setStrike(strikes[i + 1]);
      else if (["1", "2", "3", "4"].includes(k)) setSize([1, 5, 10, 25][Number(k) - 1]);
      else if (k === "enter" && connected && contract && busy === null && !(t && t.tagName === "BUTTON")) buy();
      else if (k === "?" || (k === "/" && e.shiftKey)) setHelp((h) => !h);
      else if (k === "escape") setHelp(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function share() {
    if (!contract) return;
    const url = `${window.location.origin}/trade?symbol=${symbol}&side=${side}&strike=${contract.strike}&expiry=${expiry}`;
    navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {});
  }

  const cantAfford = contract && balance !== null && balance < contract.totalCost;

  return (
    <div className="op-wrap">
      <h1 className="sr-only">Trade</h1>
      <div className="op-grid">
        <aside className="op-markets" aria-label="Stocks">
          {markets.length === 0 && <div className="op-pad lf-sk" aria-label="Loading prices">{Array.from({ length: 8 }, (_, k) => <i key={k} style={{ width: "100%", height: 34, borderRadius: 10 }} />)}</div>}
          {markets.map((m) => (
            <button key={m.symbol} className={`op-mkt ${m.symbol === symbol ? "on" : ""}`} onClick={() => { setSymbol(m.symbol); setStrike(null); }} aria-pressed={m.symbol === symbol}>
              <TokenIcon symbol={m.symbol} src={`/logos/${m.symbol}.png`} size={28} />
              <span className="op-mkt-name"><b>{m.underlying}</b><small>{m.name}</small></span>
              {(() => { const v = m.symbol === symbol && chain?.symbol === symbol ? chain.spot.usd : m.spot?.usd ?? null; return <Tick className="op-mkt-px tabular-nums" value={v} text={v === null ? "–" : usd(v)} />; })()}
            </button>
          ))}
        </aside>

        <section className="op-main">
          <div className="op-head">
            <div>
              <div className="op-title">{market?.name ?? symbol} <span className="op-muted">{market?.underlying}</span></div>
              <div className="op-meta">
                <span title={`Real-share price from ${chain?.spot.sources.map((x) => x.venue).join(" and ") ?? "…"}`}><Activity aria-hidden />{chain ? <b><Tick className="tabular-nums" value={chain.spot.usd} text={usd(chain.spot.usd)} /></b> : "…"} share price</span>
                {perps?.symbol === symbol && perps.venues.length > 0 && <span title={perps.venues.map((v) => `${v.venue}: ${v.funding > 0 ? "longs pay" : v.funding < 0 ? "shorts pay" : "flat"}`).join(", ")}><BarChart3 aria-hidden />${(perps.venues.reduce((x, v) => x + v.openInterestUsd, 0) / 1e6).toFixed(0)}M perp OI</span>}
                <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="op-cg">Data: CoinGecko API</a>
              </div>
            </div>
            <div className="op-seg" role="group" aria-label="Expiry">
              {(["1h", "1d"] as Expiry[]).map((e) => (
                <button key={e} className={expiry === e ? "on" : ""} onClick={() => setExpiry(e)} aria-pressed={expiry === e}>{e === "1h" ? "1 hour" : "1 day"}</button>
              ))}
            </div>
          </div>

          <div className="op-view" role="group" aria-label="Chart">
            {(["payoff", "price"] as const).map((v) => <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)} aria-pressed={view === v}>{v === "payoff" ? "Payoff" : "Price, 48 h"}</button>)}
          </div>
          {!session && <div className="op-session" title="Prices follow the stock perps, with volatility measured for this hour on past weekdays or weekends."><Moon aria-hidden size={14} /> US market closed · priced from the perps</div>}
          {chainError && <div className="op-alert">{chainError}</div>}
          {view === "price" ? (chain ? <PriceChart symbol={symbol} spot={chain.spot.usd} /> : <div className="op-chart op-skeleton" />) : contract && chain ? (
            <div className={reloading ? "op-dim" : ""}><PayoffChart side={side} strike={contract.strike} width={contract.width} cost={contract.totalCost} maxPayout={contract.maxPayout} spot={chain.spot.usd} size={size} /></div>
          ) : !chainError && <div className="op-chart op-skeleton" />}

          <div className="op-strikes" role="group" aria-label="Strike">
            <span className="op-muted op-small">Strike</span>
            {chain?.strikes.map((k) => (
              <button key={k} className={strike === k ? "on" : ""} onClick={() => setStrike(k)} aria-pressed={strike === k}>
                {k}
                <small>{Math.abs(k / chain.spot.usd - 1) < 0.0025 ? "at price" : `${k > chain.spot.usd ? "+" : "−"}${Math.abs((k / chain.spot.usd - 1) * 100).toFixed(1)}%`}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="op-ticket" aria-label="Order">
          <div className="op-seg op-seg-wide" role="group" aria-label="Call or put">
            <button className={side === "call" ? "on call" : ""} onClick={() => setSide("call")} aria-pressed={side === "call"} title="Pays if the price rises">Call ↑</button>
            <button className={side === "put" ? "on put" : ""} onClick={() => setSide("put")} aria-pressed={side === "put"} title="Pays if the price falls">Put ↓</button>
          </div>

          <label className="op-size">
            <span>Contracts <small className="op-muted">(1 = one share)</small></span>
            <span className="op-stepper">
              <button onClick={() => setSize((s) => Math.max(1, s - 1))} aria-label="One fewer">−</button>
              <input value={size} inputMode="numeric" onChange={(e) => setSize(Math.min(50, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1)))} aria-label="Contracts" />
              <button onClick={() => setSize((s) => Math.min(50, s + 1))} aria-label="One more">+</button>
            </span>
          </label>
          <div className="op-quick" role="group" aria-label="Quick size">
            {[1, 5, 10, 25].map((n) => <button key={n} className={size === n ? "on" : ""} onClick={() => setSize(n)} aria-pressed={size === n}>{n}</button>)}
          </div>

          {contract ? (
            <dl className={`op-facts ${reloading ? "op-dim" : ""}`}>
              <div className="op-fact-lead"><dt>Cost<span className="op-sub">also your max loss</span></dt><dd className="tabular-nums">{usd(contract.totalCost)}</dd></div>
              <div><dt>Max profit<span className="op-sub">pays up to {(contract.maxPayout / contract.totalCost).toFixed(1)}× the cost</span></dt><dd className="tabular-nums pos">{usd(contract.maxPayout - contract.totalCost)}</dd></div>
              <div><dt>Breakeven</dt><dd className="tabular-nums">{usd(contract.breakeven)}</dd></div>
              <div><dt title="The pricing model's chance that the contract pays anything at expiry, without the markup. A payout below the cost is still a loss.">Chance of any payout</dt><dd className="tabular-nums">{Math.round(contract.probItm * 100)}%</dd></div>
              <div><dt>Full payout {side === "call" ? "at or above" : "at or below"}</dt><dd className="tabular-nums">{usd(side === "call" ? contract.strike + contract.width : contract.strike - contract.width)}</dd></div>
              {greeks && <div><dt title="How much the contract's value changes for each $1 move in the stock, and what it loses per hour if the price stands still (model without markup)">Delta · decay per hour{size > 1 ? ` (${size} contracts)` : ""}</dt><dd className="tabular-nums">{greeks.delta.toFixed(2)}{greeks.theta !== null && <> · <span className="neg">{greeks.theta < 0 ? "−" : "+"}{usd(Math.abs(greeks.theta))}</span></>}</dd></div>}
              <div><dt>Settles</dt><dd>{new Date(contract.expiry * 1000).toUTCString().slice(5, 22)} UTC, in {untilText(contract.expiry, now)}</dd></div>
            </dl>
          ) : <div className="op-facts op-skeleton" style={{ height: 210 }} />}

          {contract && <button className="op-link op-small op-share" onClick={share}><Link2 aria-hidden size={14} /> {copied ? "Copied" : "Share contract"}</button>}
          {!connected ? (
            <>
              <button className="op-buy" onClick={() => setVisible(true)}>Connect wallet</button>
              <div className="op-wallet op-small op-muted"><Gift aria-hidden size={14} /> 1,000 free test USDC after you connect</div>
            </>
          ) : cantAfford || balance === 0 ? (
            <button className="op-buy" onClick={getTestUsdc} disabled={busy !== null}>{busy === "faucet" ? "Sending…" : "Get 1,000 test USDC"}</button>
          ) : (
            <button className={`op-buy ${side}`} onClick={buy} disabled={!contract || busy !== null}>
              {busy === "buy" ? "Confirm in your wallet…" : contract ? `Buy for ${usd(contract.totalCost)}` : "Pick a strike"}
            </button>
          )}
          {connected && (
            <div className="op-wallet op-small op-muted">
              Wallet {publicKey?.toBase58().slice(0, 4)}…{publicKey?.toBase58().slice(-4)} · {balance === null ? "…" : `${balance.toLocaleString("en-US", { maximumFractionDigits: 2 })} test USDC`}
              {balance !== null && balance > 0 && <> · <button className="op-link" onClick={getTestUsdc} disabled={busy !== null}>get more</button></>}
            </div>
          )}
          {notice && (
            <div className={`op-notice ${notice.kind}`} role="status">
              {notice.text} {notice.tx && <a href={explorer(notice.tx)} target="_blank" rel="noreferrer">View transaction</a>}
              {notice.kind === "ok" && notice.tx && notice.text.startsWith("Bought") && <> · <Link href="/portfolio">Your positions</Link></>}
            </div>
          )}
          {spotMint?.symbol === symbol && (
            <a className="op-jup" href={`https://jup.ag/swap/USDC-${spotMint.mint}`} target="_blank" rel="noreferrer" title="Opens Jupiter on mainnet: real money">Spot {symbol} on Jupiter <ArrowUpRight aria-hidden size={14} /></a>
          )}
          <details className="op-notes">
          <summary>Pricing and risk notes</summary>
          <p className="op-fine">
            The price uses this stock&apos;s volatility for each hour until expiry, plus a markup that keeps the pool solvent; the chance shown leaves the markup out.{" "}
            <Link href="/proof">How we tested it</Link>. Set your wallet to devnet. Test tokens have no value.
          </p>
          </details>
        </section>
      </div>
      {help && (
        <div className="op-help" role="dialog" aria-label="Keyboard shortcuts" onClick={() => setHelp(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <b>Keyboard shortcuts</b>
            <dl>
              <dt>C / P</dt><dd>Call or put</dd><dt>H / D</dt><dd>1 hour or 1 day</dd><dt>← / →</dt><dd>Strike down or up</dd>
              <dt>1 2 3 4</dt><dd>1, 5, 10 or 25 contracts</dd><dt>Enter</dt><dd>Buy (your wallet still asks to approve)</dd><dt>?</dt><dd>Show or hide this</dd>
            </dl>
          </div>
        </div>
      )}
      <p className="op-small op-muted op-keys"><button className="op-link" onClick={() => setHelp(true)}><Keyboard aria-hidden size={14} /> Shortcuts</button></p>
      <MyPositions refreshKey={bought} />
      <PoolStrip />
      <LiveFeed compact />
      <p className="op-muted op-small"><Link href="/agents">See all agents and their decisions</Link></p>
    </div>
  );
}
