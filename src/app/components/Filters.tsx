import { ListFilter } from "lucide-react";
import { useRef, useState } from "react";
import type { TokenFilter, Tristate } from "../../core/settings.ts";
import { DEFAULT_FILTER } from "../../core/settings.ts";
import styles from "./Filters.module.css";
import { Popover } from "./Popover.tsx";
import { Button, NumberField, Segmented } from "./ui.tsx";

const TRISTATE = [
  { value: "any", label: "Show" },
  { value: "hide", label: "Hide" },
  { value: "only", label: "Only" },
] as const satisfies readonly { value: Tristate; label: string }[];

const QUOTES = [
  { value: "any", label: "Any" },
  { value: "sol", label: "SOL" },
  { value: "usdc", label: "USDC" },
  { value: "other", label: "Other" },
] as const satisfies readonly { value: TokenFilter["quote"]; label: string }[];

/** How many filters differ from the defaults (search is shown separately). */
export function activeFilters(filter: TokenFilter): number {
  const keys = Object.keys(DEFAULT_FILTER) as (keyof TokenFilter)[];
  return keys.filter((key) => key !== "search" && filter[key] !== DEFAULT_FILTER[key]).length;
}

export function Filters({ filter, onChange }: { filter: TokenFilter; onChange: (patch: Partial<TokenFilter>) => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const count = activeFilters(filter);

  return (
    <div className={styles.wrap}>
      <Button ref={anchor} size="sm" variant={count > 0 ? "secondary" : "ghost"} icon={ListFilter} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Filters{count > 0 && <span className={`${styles.count} num`}>{count}</span>}
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} align="end" width={400} label="Filters">
        <div className={styles.body}>
          <fieldset className={styles.group}>
            <legend>Market cap, USD</legend>
            <div className={styles.row}>
              <NumberField label="At least" value={filter.minMcapUsd} min={0} step={1000} width={104} onChange={(v) => onChange({ minMcapUsd: v })} />
              <NumberField label="At most" value={filter.maxMcapUsd} min={0} step={1000} width={104} onChange={(v) => onChange({ maxMcapUsd: v })} />
            </div>
            <p className={styles.hint}>0 means no limit</p>
          </fieldset>

          <fieldset className={styles.group}>
            <legend>Activity in the last 5 minutes</legend>
            <div className={styles.row}>
              <NumberField label="Volume, USD" value={filter.minVolume5mUsd} min={0} step={500} width={104} onChange={(v) => onChange({ minVolume5mUsd: v })} />
              <NumberField label="Trades" value={filter.minTrades5m} min={0} width={80} onChange={(v) => onChange({ minTrades5m: v })} />
            </div>
          </fieldset>

          <fieldset className={styles.group}>
            <legend>Bonding curve</legend>
            <div className={styles.row}>
              <NumberField label="From" value={filter.minProgress} min={0} max={100} suffix="%" width={64} onChange={(v) => onChange({ minProgress: v })} />
              <NumberField label="To" value={filter.maxProgress} min={0} max={100} suffix="%" width={64} onChange={(v) => onChange({ maxProgress: v })} />
              <NumberField
                label="Launched within"
                value={filter.maxAgeMinutes}
                min={0}
                suffix="min"
                width={64}
                onChange={(v) => onChange({ maxAgeMinutes: v })}
              />
            </div>
          </fieldset>

          <div className={styles.group}>
            <span className={styles.label}>Paired with</span>
            <Segmented label="Paired with" options={QUOTES} value={filter.quote} onChange={(quote) => onChange({ quote })} size="sm" />
          </div>
          <div className={styles.pair}>
            <div className={styles.group}>
              <span className={styles.label}>Mayhem mode coins</span>
              <Segmented label="Mayhem mode coins" options={TRISTATE} value={filter.mayhem} onChange={(mayhem) => onChange({ mayhem })} size="sm" />
            </div>
            <div className={styles.group}>
              <span className={styles.label}>Creator sold half or more</span>
              <Segmented label="Creator sold half or more" options={TRISTATE} value={filter.devSold} onChange={(devSold) => onChange({ devSold })} size="sm" />
            </div>
          </div>
        </div>
        <footer className={styles.footer}>
          <Button size="sm" variant="ghost" disabled={count === 0} onClick={() => onChange({ ...DEFAULT_FILTER, search: filter.search })}>
            Reset filters
          </Button>
        </footer>
      </Popover>
    </div>
  );
}
