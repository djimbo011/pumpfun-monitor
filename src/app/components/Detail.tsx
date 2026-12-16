import { ExternalLink, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { formatChange, formatCoins, formatCount, formatDuration, formatPercent, plural, shortAddress } from "../../core/format.ts";
import { TRADERS_CAP } from "../../core/engine/state.ts";
import type { Unit } from "../../core/settings.ts";
import type { TokenDetail } from "../../core/types.ts";
import { EXTERNAL, links } from "../lib/links.ts";
import { clockTime, formatTinyPrice, moneyLabel } from "../lib/money.ts";
import { coinLabel } from "./CoinName.tsx";
import { CurveFigure } from "./CurveFigure.tsx";
import styles from "./Detail.module.css";
import { HAPPENING } from "./happenings.ts";
import { McapChart } from "./McapChart.tsx";
import { Address, Button, CoinAvatar, Icon, IconButton } from "./ui.tsx";
import { WatchToggle } from "./WatchToggle.tsx";

function Stat({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className={styles.stat} title={title}>
      <dt>{label}</dt>
      <dd className="num">{children}</dd>
    </div>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className={styles.facts}>
      {rows.map(([term, value]) => (
        <div key={term} className={styles.fact}>
          <dt>{term}</dt>
          <dd className="num">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const PHASE: Record<TokenDetail["row"]["phase"], string> = {
  curve: "Trading on the bonding curve",
  complete: "Graduated, waiting for the move to PumpSwap",
  migrated: "Trading in a PumpSwap pool",
};

export function Detail({
  detail,
  now,
  unit,
  solUsd,
  images,
  creatorWatched,
  poolsMax,
  sheet,
  onClose,
  onWatch,
  onWatchWallet,
}: {
  detail: TokenDetail;
  now: number;
  unit: Unit;
  solUsd: number | null;
  images: boolean;
  creatorWatched: boolean;
  poolsMax: number;
  sheet: boolean;
  onClose: () => void;
  onWatch: (mint: string) => void;
  onWatchWallet: (address: string, label: string) => void;
}) {
  const { row, curve, pool, dev, session } = detail;
  const heading = useRef<HTMLHeadingElement>(null);
  const name = coinLabel(row);
  const value = (sol: number | null) => moneyLabel(sol, unit, solUsd);
  const usd = unit === "usd" && solUsd !== null;
  const price = row.priceSol === null ? "—" : usd ? `$${formatTinyPrice(row.priceSol * solUsd!)}` : `${formatTinyPrice(row.priceSol)} SOL`;
  const quoteSymbol = row.quoteSymbol;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [row.mint]);

  const outbound: [string, string][] = [
    ["pump.fun", links.pumpCoin(row.mint)],
    ["DEX Screener", links.dexscreener(row.mint)],
    ["Solscan", links.token(row.mint)],
  ];
  if (detail.links.website) outbound.push(["Website", detail.links.website]);
  if (detail.links.twitter) outbound.push(["X", detail.links.twitter]);
  if (detail.links.telegram) outbound.push(["Telegram", detail.links.telegram]);

  const devShare = dev && dev.boughtCoins > 0 ? dev.soldCoins / dev.boughtCoins : null;

  return (
    <aside className={sheet ? `${styles.drawer} ${styles.sheet}` : styles.drawer} aria-labelledby="detail-title">
      <header className={styles.header}>
        <CoinAvatar key={row.image ?? "none"} image={row.image} symbol={row.symbol} size={40} show={images} />
        <div className={styles.titles}>
          <h2 id="detail-title" ref={heading} tabIndex={-1} className={styles.title}>
            {row.name || name}
          </h2>
          <div className={styles.subtitle}>
            {row.symbol && <span>{row.symbol}</span>}
            <Address value={row.mint} href={links.token(row.mint)} />
          </div>
        </div>
        <WatchToggle watched={row.watched} name={name} onToggle={() => onWatch(row.mint)} />
        <IconButton label="Close details" icon={X} onClick={onClose} />
      </header>

      <div className={styles.scroll}>
        <nav className={styles.links} aria-label={`${name} elsewhere`}>
          {outbound.map(([label, href]) => (
            <a key={label} href={href} {...EXTERNAL} className={styles.link}>
              {label}
              <Icon icon={ExternalLink} size={12} />
            </a>
          ))}
        </nav>

        <section className={styles.section} aria-label="Market">
          <div className={styles.hero}>
            <span className={styles.heroLabel}>Market cap</span>
            <span className={`${styles.heroValue} num`}>{value(row.mcapSol)}</span>
            {row.change5m !== null && (
              <span className={`${styles.heroChange} num ${row.change5m > 0 ? "buy" : row.change5m < 0 ? "sell" : ""}`}>
                {formatChange(row.change5m)} in 5m
              </span>
            )}
          </div>
          <dl className={styles.stats}>
            <Stat label="Price">{price}</Stat>
            <Stat label="Volume 5m">{value(row.volume5mSol)}</Stat>
            <Stat label="Trades 5m" title={`${plural(row.buys5m, "buy")}, ${plural(row.sells5m, "sell")}`}>
              {formatCount(row.trades5m)}
              <span className={styles.split}>
                {" "}
                <span className="buy">{row.buys5m}</span>/<span className="sell">{row.sells5m}</span>
              </span>
            </Stat>
            <Stat label="Volume 1h">{value(row.volume1hSol)}</Stat>
          </dl>
          <p className={styles.phase}>
            {PHASE[row.phase]}
            {row.mayhem && " · Mayhem mode"}
            {quoteSymbol !== "SOL" && ` · Paired with ${quoteSymbol}`}
          </p>
        </section>

        <section className={styles.section} aria-label="Market cap chart">
          <McapChart series={detail.series} supply={detail.supply} now={now} unit={unit} solUsd={solUsd} />
        </section>

        {curve && row.phase !== "migrated" && (
          <section className={styles.section} aria-labelledby="curve-title">
            <h3 id="curve-title" className={styles.sectionTitle}>
              Bonding curve
            </h3>
            <CurveFigure detail={detail} unit={unit} solUsd={solUsd} />
            <Facts
              rows={[
                ["Sold", formatPercent(row.progress, 1)],
                ["Left to graduate", curve.toCompleteSol === null ? "—" : value(curve.toCompleteSol)],
                [`${quoteSymbol} in the curve`, `${formatCoins(curve.realQuote)} ${quoteSymbol}`],
                ["Coins left on the curve", formatCoins(curve.realToken)],
              ]}
            />
          </section>
        )}

        {pool && (
          <section className={styles.section} aria-labelledby="pool-title">
            <h3 id="pool-title" className={styles.sectionTitle}>
              PumpSwap pool
            </h3>
            <Facts
              rows={[
                ["Liquidity", value(pool.liquiditySol)],
                ["Change 5m", row.liquidityChange5m === null ? "—" : formatChange(row.liquidityChange5m)],
                ["Coins in pool", formatCoins(pool.baseCoins)],
                [`${quoteSymbol} in pool`, `${formatCoins(pool.quoteAmount)} ${quoteSymbol}`],
                ["Pool", <Address key="pool" value={pool.address} href={links.account(pool.address)} />],
                ["Updated", `${formatDuration(now - pool.updatedAt)} ago`],
              ]}
            />
            <p className={styles.note}>
              {pool.tracked
                ? "This pool streams live: every swap and liquidity change updates it."
                : `Not streaming: only the ${poolsMax} busiest or watched pools stream live. Star the coin to stream its pool.`}
            </p>
          </section>
        )}

        {detail.creator && (
          <section className={styles.section} aria-labelledby="creator-title">
            <div className={styles.sectionHead}>
              <h3 id="creator-title" className={styles.sectionTitle}>
                Creator
              </h3>
              <Button size="sm" variant={creatorWatched ? "secondary" : "ghost"} onClick={() => onWatchWallet(detail.creator!, `${name} creator`)}>
                {creatorWatched ? "Watching wallet" : "Watch wallet"}
              </Button>
            </div>
            <Facts
              rows={[
                ["Wallet", <Address key="creator" value={detail.creator} href={links.account(detail.creator)} />],
                ["Bought", dev && dev.boughtCoins > 0 ? `${formatCoins(dev.boughtCoins)} coins` : "Nothing seen"],
                [
                  "Sold",
                  dev && dev.soldCoins > 0
                    ? `${formatCoins(dev.soldCoins)} coins${devShare === null ? "" : `, ${formatPercent(Math.min(1, devShare))} of the buys`}`
                    : "Nothing seen",
                ],
                ["Last sell", dev?.lastSellAt ? `${formatDuration(now - dev.lastSellAt)} ago` : "—"],
              ]}
            />
            <p className={styles.note}>Counted from the creator's trades since the stream started.</p>
          </section>
        )}

        <section className={styles.section} aria-labelledby="session-title">
          <h3 id="session-title" className={styles.sectionTitle}>
            Since the stream started
          </h3>
          <Facts
            rows={[
              ["Trades", `${formatCount(session.trades)} (${plural(session.buys, "buy")}, ${plural(session.sells, "sell")})`],
              ["Volume", value(session.volumeSol)],
              ["Traders", session.traders >= TRADERS_CAP ? `${formatCount(TRADERS_CAP)}+` : formatCount(session.traders)],
              ["Highest market cap", value(session.highMcapSol)],
              [
                "Launched",
                row.launchedAt === null
                  ? `before the stream, first seen ${formatDuration(now - row.firstSeenAt)} ago`
                  : `${formatDuration(now - row.launchedAt)} ago`,
              ],
            ]}
          />
        </section>

        {detail.trades.length > 0 && (
          <section className={styles.section} aria-labelledby="trades-title">
            <h3 id="trades-title" className={styles.sectionTitle}>
              Latest trades
            </h3>
            <ol className={styles.trades}>
              {detail.trades.map((trade) => (
                <li key={trade.id} className={styles.trade}>
                  <a href={links.tx(trade.signature)} {...EXTERNAL} className={styles.tradeLink} title="Open the transaction on Solscan">
                    <span className="mono muted">{clockTime(trade.at)}</span>
                    <span className={trade.side}>{trade.side === "buy" ? "Buy" : "Sell"}</span>
                    <span className="num">{value(trade.valueSol)}</span>
                    <span className={styles.tradeWho}>
                      {trade.isDev && <span className={styles.devTag}>Dev</span>}
                      {trade.traderLabel ?? <span className="mono">{shortAddress(trade.trader)}</span>}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </section>
        )}

        {detail.happenings.length > 0 && (
          <section className={styles.section} aria-labelledby="history-title">
            <h3 id="history-title" className={styles.sectionTitle}>
              History
            </h3>
            <ol className={styles.history}>
              {detail.happenings.map((item) => (
                <li key={item.id} className={styles.historyItem}>
                  <Icon icon={HAPPENING[item.kind].icon} size={14} />
                  <span>{HAPPENING[item.kind].label}</span>
                  {item.valueSol !== null && <span className="num muted">{value(item.valueSol)}</span>}
                  <span className={styles.historyTime}>
                    {item.signature ? (
                      <a href={links.tx(item.signature)} {...EXTERNAL} className="mono">
                        {clockTime(item.at)}
                      </a>
                    ) : (
                      <span className="mono">{clockTime(item.at)}</span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {(detail.description || detail.uri) && (
          <section className={styles.section} aria-labelledby="about-title">
            <h3 id="about-title" className={styles.sectionTitle}>
              From the coin's metadata
            </h3>
            {detail.description && <p className={styles.description}>{detail.description}</p>}
            {detail.uri && (
              <p className={styles.note}>
                Metadata file:{" "}
                <a href={detail.uri.startsWith("http") ? detail.uri : undefined} {...EXTERNAL} className={styles.uri}>
                  {detail.uri}
                </a>
              </p>
            )}
            <p className={styles.note}>Written by the creator and not checked by anyone.</p>
          </section>
        )}
      </div>
    </aside>
  );
}
