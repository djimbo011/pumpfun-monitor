import { X } from "lucide-react";
import { shortAddress } from "../../core/format.ts";
import type { AlertItem } from "../../core/types.ts";
import { RULE_LABEL } from "./alertRules.ts";
import styles from "./Toasts.module.css";
import { Icon } from "./ui.tsx";

/** New alerts, briefly. The region is polite so screen readers announce them without interrupting. */
export function Toasts({ items, onOpen, onDismiss }: { items: AlertItem[]; onOpen: (alert: AlertItem) => void; onDismiss: (id: string) => void }) {
  return (
    <div className={styles.stack} role="status" aria-live="polite">
      {items.map((alert) => (
        <div key={alert.id} className={styles.toast}>
          <button type="button" className={styles.body} onClick={() => onOpen(alert)}>
            <span className={styles.rule}>{alert.symbol ?? (alert.mint ? shortAddress(alert.mint) : RULE_LABEL[alert.rule])}</span>
            <span className={styles.title}>{alert.title}</span>
            <span className={styles.detail}>{alert.detail}</span>
          </button>
          <button type="button" className={styles.close} aria-label="Dismiss" onClick={() => onDismiss(alert.id)}>
            <Icon icon={X} size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
