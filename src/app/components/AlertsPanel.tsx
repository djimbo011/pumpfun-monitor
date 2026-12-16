import { formatDuration, shortAddress } from "../../core/format.ts";
import type { AlertItem } from "../../core/types.ts";
import { RULE_LABEL } from "./alertRules.ts";
import styles from "./AlertsPanel.module.css";
import { Button, Empty } from "./ui.tsx";

export function AlertList({ items, now, onSelect }: { items: AlertItem[]; now: number; onSelect: (mint: string) => void }) {
  return (
    <ol className={styles.list}>
      {items.map((alert) => (
        <li key={alert.id}>
          <button type="button" className={styles.item} disabled={!alert.mint} onClick={() => alert.mint && onSelect(alert.mint)}>
            <span className={styles.meta}>
              <span className={styles.coin}>{alert.symbol ?? (alert.mint ? shortAddress(alert.mint) : RULE_LABEL[alert.rule])}</span>
              <span className="mono">{formatDuration(now - alert.at)}</span>
            </span>
            <span className={styles.title}>{alert.title}</span>
            <span className={styles.detail}>{alert.detail}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The alert log: everything the rules raised this session, newest first. */
export function AlertsPanel({
  items,
  now,
  onSelect,
  onClear,
  onRules,
}: {
  items: AlertItem[];
  now: number;
  onSelect: (mint: string) => void;
  onClear: () => void;
  onRules: () => void;
}) {
  return (
    <div className={styles.panel}>
      <header className={styles.header}>
        <h2 className={styles.heading}>Alerts</h2>
        <Button size="sm" variant="ghost" onClick={onRules}>
          Rules
        </Button>
        <Button size="sm" variant="ghost" disabled={items.length === 0} onClick={onClear}>
          Clear
        </Button>
      </header>
      {items.length === 0 ? (
        <Empty title="No alerts yet">Alerts appear when a rule matches. Volume spikes need ten minutes of history first.</Empty>
      ) : (
        <AlertList items={items} now={now} onSelect={onSelect} />
      )}
    </div>
  );
}
