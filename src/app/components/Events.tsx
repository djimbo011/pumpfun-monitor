import { formatDuration, shortAddress } from "../../core/format.ts";
import type { Unit } from "../../core/settings.ts";
import type { Happening } from "../../core/types.ts";
import { moneyLabel } from "../lib/money.ts";
import styles from "./Events.module.css";
import { HAPPENING } from "./happenings.ts";
import { Empty, Icon, PanelHeader } from "./ui.tsx";

/** Graduations, migrations and pool liquidity changes, newest first. */
export function Events({
  items,
  now,
  unit,
  solUsd,
  onSelect,
}: {
  items: Happening[];
  now: number;
  unit: Unit;
  solUsd: number | null;
  onSelect: (mint: string) => void;
}) {
  return (
    <section className={styles.panel} aria-labelledby="events-title">
      <PanelHeader title="Events" id="events-title" meta={items.length > 0 ? `${items.length}` : undefined} />
      {items.length === 0 ? (
        <Empty title="No events yet">Graduations, moves to PumpSwap and pool deposits or withdrawals show here.</Empty>
      ) : (
        <ol className={styles.list}>
          {items.map((item) => {
            const kind = HAPPENING[item.kind];
            return (
              <li key={item.id}>
                <button type="button" className={styles.row} data-kind={item.kind} onClick={() => onSelect(item.mint)}>
                  <span className={styles.icon}>
                    <Icon icon={kind.icon} size={14} />
                  </span>
                  <span className={styles.text}>
                    <span className={styles.symbol}>{item.symbol ?? shortAddress(item.mint)}</span>
                    <span className={styles.kind}>{kind.label}</span>
                  </span>
                  <span className={`${styles.value} num`}>{item.valueSol === null ? "" : moneyLabel(item.valueSol, unit, solUsd)}</span>
                  <span className={`${styles.age} mono`}>{formatDuration(now - item.at)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
