import { Bell, Settings as SettingsIcon } from "lucide-react";
import type { RefObject } from "react";
import { useRef, useState } from "react";
import { formatCount, formatDelay, formatDuration, formatUsd, plural } from "../../core/format.ts";
import type { Unit } from "../../core/settings.ts";
import type { Snapshot, StreamStatus } from "../../core/types.ts";
import { moneyLabel } from "../lib/money.ts";
import { Popover } from "./Popover.tsx";
import styles from "./TopBar.module.css";
import { IconButton, Segmented } from "./ui.tsx";

const STATE_LABEL: Record<StreamStatus["state"], string> = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  offline: "Offline",
  replaying: "Replay",
  finished: "Replay ended",
};

const UNITS = [
  { value: "usd", label: "USD" },
  { value: "sol", label: "SOL" },
] as const;

export function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 32 32" aria-hidden>
      <path d="M6 25 C 14 24.5, 20 21, 25 8" fill="none" stroke="#3a3a3e" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M6 25 C 12 24.6, 16.5 22.6, 19.6 19" fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="19.6" cy="19" r="3.4" fill="var(--accent)" />
    </svg>
  );
}

/** Above this, the status pill says how far behind the chain the feed is. */
const SLOW_DELAY_MS = 5_000;

/** How long since the last message, on the engine clock, decides how alive the dot looks. */
function freshness(status: StreamStatus, now: number): "fresh" | "quiet" {
  if (status.state !== "live" && status.state !== "replaying") return "quiet";
  return status.lastEventAt !== null && now - status.lastEventAt < 3_000 ? "fresh" : "quiet";
}

function StatusDetails({ status, now, delayMs }: { status: StreamStatus; now: number; delayMs: number | null }) {
  const rows: [string, string][] = [
    ["Source", status.label],
    ["Endpoint", status.endpoint || "—"],
    ["Behind chain", delayMs === null ? "—" : formatDelay(delayMs)],
  ];
  if (status.kind === "rpc") {
    rows.push(
      ["Connected for", formatDuration(now - status.since)],
      ["Reconnects", formatCount(status.reconnects)],
      ["Gaps", status.gaps === 0 ? "None" : `${status.gaps}, ${plural(status.missedSlots, "slot")} missed`],
      ["Subscriptions", formatCount(status.subscriptions)],
      ["Last slot", status.lastSlot === null ? "—" : formatCount(status.lastSlot)],
      ["Last message", status.lastEventAt === null ? "—" : `${formatDuration(now - status.lastEventAt)} ago`],
    );
  }
  return (
    <div className={styles.details}>
      <dl className={styles.detailList}>
        {rows.map(([term, value]) => (
          <div key={term} className={styles.detailRow}>
            <dt>{term}</dt>
            <dd className="num">{value}</dd>
          </div>
        ))}
      </dl>
      {status.error && <p className={styles.detailError}>{status.error}</p>}
      <p className={styles.detailNote}>
        Behind chain is the median time from a trade&rsquo;s block to its arrival here, over the last 10 seconds.
        {status.kind === "rpc"
          ? " Gaps are periods the socket was down. Trades inside a gap are missing from volumes and the tape; curves and pools catch up with the next trade."
          : " A replay keeps the delays of the recorded session."}
      </p>
    </div>
  );
}

export function TopBar({
  snapshot,
  unit,
  onUnit,
  unread,
  alertsOpen,
  onAlerts,
  onSettings,
  compact,
  alertsAnchor,
}: {
  snapshot: Snapshot | null;
  unit: Unit;
  onUnit: (unit: Unit) => void;
  unread: number;
  alertsOpen: boolean;
  onAlerts: () => void;
  onSettings: () => void;
  compact: boolean;
  alertsAnchor: RefObject<HTMLButtonElement | null>;
}) {
  const [statusOpen, setStatusOpen] = useState(false);
  const statusButton = useRef<HTMLButtonElement>(null);
  const status = snapshot?.status;
  const now = snapshot?.at ?? 0;
  const delayMs = snapshot?.rates.delayMs ?? null;
  const slow = delayMs !== null && delayMs > SLOW_DELAY_MS && (status?.state === "live" || status?.state === "replaying");

  return (
    <header className={styles.bar}>
      <div className={styles.brand}>
        <Mark />
        <span className={styles.name}>Curvewatch</span>
      </div>

      {status && (
        <div className={styles.statusWrap}>
          <button
            ref={statusButton}
            type="button"
            className={styles.status}
            data-state={status.state}
            data-fresh={freshness(status, now)}
            aria-expanded={statusOpen}
            onClick={() => setStatusOpen((open) => !open)}
          >
            <span className={styles.dot} aria-hidden />
            <span>{STATE_LABEL[status.state]}</span>
            {slow ? (
              <span className={styles.endpoint}>{formatDelay(delayMs)} behind</span>
            ) : (
              !compact && status.kind === "rpc" && <span className={styles.endpoint}>{status.label}</span>
            )}
          </button>
          <Popover open={statusOpen} onClose={() => setStatusOpen(false)} anchor={statusButton} align="start" width={320} label="Connection">
            <StatusDetails status={status} now={now} delayMs={delayMs} />
          </Popover>
        </div>
      )}

      {snapshot && !compact && (
        <dl className={styles.stats}>
          <div>
            <dt>SOL</dt>
            <dd className="num">{snapshot.solUsd === null ? "—" : formatUsd(snapshot.solUsd)}</dd>
          </div>
          <div>
            <dt>Trades</dt>
            <dd className="num">{snapshot.rates.tradesPerSecond.toFixed(0)}/s</dd>
          </div>
          <div>
            <dt>Launches</dt>
            <dd className="num">{snapshot.rates.launchesPerMinute.toFixed(1)}/min</dd>
          </div>
          <div>
            <dt>Volume 5m</dt>
            <dd className="num">{moneyLabel(snapshot.rates.volume5mSol, unit, snapshot.solUsd)}</dd>
          </div>
          <div>
            <dt>Migrations 1h</dt>
            <dd className="num">{snapshot.rates.migrationsLastHour}</dd>
          </div>
        </dl>
      )}

      <div className={styles.actions}>
        {!compact && <Segmented label="Show values in" options={UNITS} value={unit} onChange={onUnit} size="sm" />}
        <IconButton
          ref={alertsAnchor}
          label={unread > 0 ? `Alerts, ${unread} new` : "Alerts"}
          icon={Bell}
          badge={unread}
          aria-expanded={alertsOpen}
          onClick={onAlerts}
        />
        <IconButton label="Settings" icon={SettingsIcon} onClick={onSettings} />
      </div>
    </header>
  );
}
