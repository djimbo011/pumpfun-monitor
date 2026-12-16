import { Pause } from "lucide-react";
import { useState } from "react";
import { formatCoins, shortAddress } from "../../core/format.ts";
import type { TapeSettings, Unit } from "../../core/settings.ts";
import type { TradeRow } from "../../core/types.ts";
import { clockTime, effectiveUnit, money } from "../lib/money.ts";
import styles from "./Tape.module.css";
import { Empty, NumberField, PanelHeader, Segmented } from "./ui.tsx";

const SIDES = [
  { value: "all", label: "All" },
  { value: "buy", label: "Buys" },
  { value: "sell", label: "Sells" },
] as const;

const SCOPES = [
  { value: "all", label: "All coins" },
  { value: "watchlist", label: "Watchlist" },
] as const;

/**
 * Every confirmed buy and sell, newest first. While the pointer is over the list it stops moving,
 * so a row can be read and clicked; trades keep arriving and show up when the pointer leaves.
 */
export function Tape({
  trades,
  settings,
  unit,
  solUsd,
  live,
  onChange,
  onSelect,
}: {
  trades: TradeRow[];
  settings: TapeSettings;
  unit: Unit;
  solUsd: number | null;
  live: boolean;
  onChange: (patch: Partial<TapeSettings>) => void;
  onSelect: (mint: string) => void;
}) {
  const [frozen, setFrozen] = useState<TradeRow[] | null>(null);
  const shown = frozen ?? trades;
  const waiting = frozen ? trades.findIndex((t) => t.id === frozen[0]?.id) : 0;
  const shownUnit = effectiveUnit(unit, solUsd);

  return (
    <section className={styles.panel} aria-labelledby="tape-title">
      <PanelHeader title="Tape" id="tape-title" meta={frozen ? undefined : `${shown.length} latest`}>
        {frozen && (
          <span className={styles.paused}>
            <Pause size={12} strokeWidth={1.5} aria-hidden />
            Paused{waiting > 0 ? `, ${waiting} new` : waiting < 0 ? ", more new" : ""}
          </span>
        )}
      </PanelHeader>
      <div className={styles.controls}>
        <Segmented label="Side" options={SIDES} value={settings.side} onChange={(side) => onChange({ side })} size="sm" />
        <Segmented label="Coins" options={SCOPES} value={settings.scope} onChange={(scope) => onChange({ scope })} size="sm" />
        <NumberField label="Min" inline value={settings.minSol} min={0} step={0.5} suffix="SOL" width={56} onChange={(minSol) => onChange({ minSol })} />
      </div>
      {shown.length === 0 ? (
        <Empty title={live ? "No trades match yet" : "No trades yet"}>
          {settings.scope === "watchlist" ? "Trades in watched coins and by watched wallets show here." : "Lower the minimum size or switch sides."}
        </Empty>
      ) : (
        <ol
          className={styles.list}
          aria-label="Latest trades"
          onPointerEnter={(event) => event.pointerType === "mouse" && setFrozen(trades)}
          onPointerLeave={() => setFrozen(null)}
        >
          {shown.map((trade) => (
            <li key={trade.id}>
              <button type="button" className={styles.row} data-dev={trade.isDev || undefined} onClick={() => onSelect(trade.mint)}>
                <span className={`${styles.time} mono`}>{clockTime(trade.at)}</span>
                <span className={`${styles.side} ${trade.side}`}>{trade.side === "buy" ? "Buy" : "Sell"}</span>
                <span className={styles.symbol}>{trade.symbol ?? shortAddress(trade.mint)}</span>
                <span
                  className={`${styles.value} num`}
                  title={`${formatCoins(trade.coins)} coins for ${trade.quoteAmount.toPrecision(4)} ${trade.quoteSymbol}`}
                >
                  {money(trade.valueSol, unit, solUsd)}
                  {shownUnit === "sol" && trade.valueSol !== null && <span className={styles.unit}> SOL</span>}
                </span>
                <span className={styles.trader}>
                  {trade.isDev ? <span className={styles.dev}>Dev</span> : null}
                  <span className={trade.traderLabel ? styles.label : "mono"}>{trade.traderLabel ?? shortAddress(trade.trader)}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
