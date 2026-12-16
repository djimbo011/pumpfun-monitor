import { formatDuration, formatPercent, plural } from "../../core/format.ts";
import type { Unit } from "../../core/settings.ts";
import type { TokenRow } from "../../core/types.ts";
import { moneyLabel } from "../lib/money.ts";
import { CoinName, coinLabel } from "./CoinName.tsx";
import { CurveGlyph } from "./CurveGlyph.tsx";
import styles from "./LaunchFeed.module.css";
import { CoinAvatar, Empty, PanelHeader } from "./ui.tsx";
import { WatchToggle } from "./WatchToggle.tsx";

/** Newest coins first, straight from CreateEvents. */
export function LaunchFeed({
  launches,
  now,
  perMinute,
  unit,
  solUsd,
  images,
  selected,
  onSelect,
  onWatch,
  live,
}: {
  launches: TokenRow[];
  now: number;
  perMinute: number;
  unit: Unit;
  solUsd: number | null;
  images: boolean;
  selected: string | null;
  onSelect: (mint: string) => void;
  onWatch: (mint: string) => void;
  live: boolean;
}) {
  return (
    <section className={styles.panel} aria-labelledby="launches-title">
      <PanelHeader title="Launches" id="launches-title" meta={launches.length > 0 ? `${perMinute.toFixed(1)} per min` : undefined} />
      {launches.length === 0 ? (
        <Empty title={live ? "Waiting for the next launch" : "No launches yet"}>New coins appear here the moment their create transaction confirms.</Empty>
      ) : (
        <ol className={styles.list}>
          {launches.map((row) => {
            const dev = row.devSold !== null && row.devSold >= 0.5;
            return (
              <li key={row.mint} className={styles.item} aria-current={row.mint === selected || undefined}>
                <button type="button" className={styles.open} onClick={() => onSelect(row.mint)} aria-label={`Open ${coinLabel(row)}`}>
                  <CoinAvatar key={row.image ?? "none"} image={row.image} symbol={row.symbol} size={32} show={images} />
                  <span className={styles.body}>
                    <span className={styles.top}>
                      <CoinName symbol={row.symbol} name={row.name} mint={row.mint} />
                      <span className={`${styles.age} mono`}>{row.launchedAt === null ? "" : formatDuration(now - row.launchedAt)}</span>
                    </span>
                    <span className={styles.bottom}>
                      <span className="num">{moneyLabel(row.mcapSol, unit, solUsd)}</span>
                      <span className={styles.curve}>
                        <CurveGlyph progress={row.progress} phase={row.phase} />
                        <span className="num">{row.phase === "migrated" ? "Pool" : formatPercent(row.progress)}</span>
                      </span>
                      {dev && <span className={styles.flag}>Dev sold {formatPercent(row.devSold ?? 0)}</span>}
                      {!dev && row.trades5m > 0 && <span className={`${styles.trades} num`}>{plural(row.trades5m, "trade")}</span>}
                    </span>
                  </span>
                </button>
                <WatchToggle watched={row.watched} name={coinLabel(row)} onToggle={() => onWatch(row.mint)} />
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
