import { ArrowDown, ArrowUp, Search } from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";
import { useRef } from "react";
import { formatChange, formatCount, formatDuration, formatPercent, plural } from "../../core/format.ts";
import type { SortDir, SortKey, TokenFilter, Unit, ViewSettings, ViewTab } from "../../core/settings.ts";
import type { TokenRow } from "../../core/types.ts";
import { useElementSize } from "../hooks/useElementSize.ts";
import type { Layout } from "../hooks/useLayout.ts";
import { effectiveUnit, money } from "../lib/money.ts";
import { CoinName, coinLabel } from "./CoinName.tsx";
import { CurveGlyph } from "./CurveGlyph.tsx";
import { Filters, activeFilters } from "./Filters.tsx";
import styles from "./TokenTable.module.css";
import { CoinAvatar, Empty } from "./ui.tsx";
import { WatchToggle } from "./WatchToggle.tsx";

const TABS: { id: ViewTab; label: string; description: string }[] = [
  { id: "hot", label: "Hot", description: "Coins with trades, busiest first" },
  { id: "new", label: "New", description: "Coins launched since the stream started" },
  { id: "graduating", label: "Graduating", description: "Bonding curves past 50%, closest to graduation first" },
  { id: "migrated", label: "Migrated", description: "Coins trading in PumpSwap pools" },
  { id: "watchlist", label: "Watchlist", description: "Coins you starred" },
];

type ColumnId = "age" | "mcap" | "change" | "volume5m" | "volume1h" | "trades" | "curve" | "liquidity" | "liquidityChange" | "last";

interface Column {
  id: ColumnId;
  label: string;
  sort: SortKey;
  /** Room the column needs, padding included, in CSS pixels. */
  width: number;
  /** Shows the money unit after the label. */
  money?: boolean;
}

const COLUMN: Record<ColumnId, Column> = {
  age: { id: "age", label: "Age", sort: "age", width: 64 },
  mcap: { id: "mcap", label: "Market cap", sort: "mcap", width: 100, money: true },
  change: { id: "change", label: "5m", sort: "change5m", width: 76 },
  volume5m: { id: "volume5m", label: "Volume 5m", sort: "volume5m", width: 104, money: true },
  volume1h: { id: "volume1h", label: "Volume 1h", sort: "volume1h", width: 104, money: true },
  trades: { id: "trades", label: "Trades 5m", sort: "trades5m", width: 112 },
  curve: { id: "curve", label: "Curve", sort: "progress", width: 108 },
  liquidity: { id: "liquidity", label: "Liquidity", sort: "liquidity", width: 100, money: true },
  liquidityChange: { id: "liquidityChange", label: "Liquidity 5m", sort: "liquidityChange", width: 108 },
  last: { id: "last", label: "Last trade", sort: "lastTrade", width: 88 },
};

/** Room for the star, image and name. */
const COIN_WIDTH = 220;

/** Columns per tab in display order, and the order they are dropped in when space runs out (last goes first). */
const TAB_COLUMNS: Record<ViewTab, { order: ColumnId[]; priority: ColumnId[] }> = {
  hot: {
    order: ["age", "mcap", "change", "volume5m", "volume1h", "trades", "curve", "liquidity", "last"],
    priority: ["mcap", "change", "volume5m", "curve", "age", "trades", "volume1h", "liquidity", "last"],
  },
  new: {
    order: ["age", "mcap", "change", "volume5m", "trades", "curve", "last"],
    priority: ["age", "mcap", "curve", "change", "volume5m", "trades", "last"],
  },
  graduating: {
    order: ["age", "mcap", "change", "volume5m", "trades", "curve", "last"],
    priority: ["curve", "mcap", "change", "volume5m", "age", "trades", "last"],
  },
  migrated: {
    order: ["age", "mcap", "change", "volume5m", "volume1h", "trades", "liquidity", "liquidityChange", "last"],
    priority: ["liquidity", "mcap", "liquidityChange", "change", "volume5m", "trades", "age", "volume1h", "last"],
  },
  watchlist: {
    order: ["age", "mcap", "change", "volume5m", "volume1h", "trades", "curve", "liquidity", "last"],
    priority: ["mcap", "change", "curve", "volume5m", "last", "liquidity", "trades", "age", "volume1h"],
  },
};

/** The most important columns that fit in `width`, shown in their display order. */
function columnsFor(tab: ViewTab, width: number): Column[] {
  const { order, priority } = TAB_COLUMNS[tab];
  const chosen = new Set<ColumnId>();
  let used = COIN_WIDTH;
  for (const id of priority) {
    if (chosen.size >= 2 && used + COLUMN[id].width > width) break;
    chosen.add(id);
    used += COLUMN[id].width;
  }
  return order.filter((id) => chosen.has(id)).map((id) => COLUMN[id]);
}

/** Default direction when a column is first clicked: newest first for age, largest first elsewhere. */
const firstDirection = (key: SortKey): SortDir => (key === "age" ? "asc" : "desc");

function Change({ value }: { value: number | null }) {
  if (value === null) return <span className="muted">—</span>;
  const tone = value > 0.0005 ? "buy" : value < -0.0005 ? "sell" : undefined;
  return <span className={tone}>{formatChange(value)}</span>;
}

function TradeSplit({ buys, sells }: { buys: number; sells: number }) {
  const total = buys + sells;
  return (
    <span className={styles.split} title={`${plural(buys, "buy")}, ${plural(sells, "sell")}`}>
      <span className="num">{formatCount(total)}</span>
      {total > 0 && (
        <span className={styles.splitBar} aria-hidden>
          {buys > 0 && <span className={styles.splitBuy} style={{ flexGrow: buys }} />}
          {sells > 0 && <span className={styles.splitSell} style={{ flexGrow: sells }} />}
        </span>
      )}
    </span>
  );
}

function Cell({ column, row, now, unit, solUsd }: { column: Column; row: TokenRow; now: number; unit: Unit; solUsd: number | null }) {
  switch (column.id) {
    case "age":
      return row.launchedAt !== null ? (
        <span className="mono">{formatDuration(now - row.launchedAt)}</span>
      ) : (
        <span className="mono muted" title="Launched before the stream started; first seen this long ago">
          &gt;{formatDuration(now - row.firstSeenAt)}
        </span>
      );
    case "mcap":
      return <span className="num">{money(row.mcapSol, unit, solUsd)}</span>;
    case "change":
      return <Change value={row.change5m} />;
    case "volume5m":
      return <span className="num">{row.volume5mSol > 0 ? money(row.volume5mSol, unit, solUsd) : <span className="muted">—</span>}</span>;
    case "volume1h":
      return <span className="num">{row.volume1hSol > 0 ? money(row.volume1hSol, unit, solUsd) : <span className="muted">—</span>}</span>;
    case "trades":
      return <TradeSplit buys={row.buys5m} sells={row.sells5m} />;
    case "curve":
      return (
        <span className={styles.curve}>
          <CurveGlyph progress={row.progress} phase={row.phase} />
          <span className="num">{row.phase === "migrated" ? "Pool" : row.phase === "complete" ? "100%" : formatPercent(row.progress)}</span>
        </span>
      );
    case "liquidity":
      return <span className="num">{row.liquiditySol === null ? <span className="muted">—</span> : money(row.liquiditySol, unit, solUsd)}</span>;
    case "liquidityChange":
      return <Change value={row.liquidityChange5m} />;
    case "last":
      return <span className="mono muted">{row.lastTradeAt === null ? "—" : formatDuration(now - row.lastTradeAt)}</span>;
  }
}

export function TokenTable({
  view,
  rows,
  total,
  tracked,
  watchCount,
  now,
  unit,
  solUsd,
  images,
  layout,
  selected,
  live,
  searchRef,
  onTab,
  onSort,
  onFilter,
  onSelect,
  onWatch,
}: {
  view: ViewSettings;
  rows: TokenRow[];
  total: number;
  tracked: number;
  watchCount: number;
  now: number;
  unit: Unit;
  solUsd: number | null;
  images: boolean;
  layout: Layout;
  selected: string | null;
  live: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  onTab: (tab: ViewTab) => void;
  onSort: (sort: { key: SortKey; dir: SortDir }) => void;
  onFilter: (patch: Partial<TokenFilter>) => void;
  onSelect: (mint: string) => void;
  onWatch: (mint: string) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(scroll);
  const columns = columnsFor(view.tab, width || 1200);
  const shownUnit = effectiveUnit(unit, solUsd);
  const tab = TABS.find((t) => t.id === view.tab) ?? TABS[0]!;
  const filtered = view.filter.search.trim() !== "" || activeFilters(view.filter) > 0;

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((t) => t.id === view.tab);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = TABS[(index + step + TABS.length) % TABS.length]!;
    onTab(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };

  return (
    <section className={styles.panel} aria-label="Coins">
      <div className={styles.tabs} role="tablist" aria-label="Coin lists" onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={t.id === view.tab}
            aria-controls="coin-table"
            tabIndex={t.id === view.tab ? 0 : -1}
            className={styles.tab}
            onClick={() => onTab(t.id)}
          >
            {t.label}
            {t.id === "watchlist" && watchCount > 0 && <span className={`${styles.tabCount} num`}>{watchCount}</span>}
          </button>
        ))}
      </div>

      <div className={styles.toolbar}>
        <label className={styles.search}>
          <Search size={16} strokeWidth={1.5} aria-hidden />
          <span className="visually-hidden">Search coins</span>
          <input
            ref={searchRef}
            type="search"
            placeholder="Name, symbol or mint"
            value={view.filter.search}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onFilter({ search: event.target.value })}
          />
          <kbd className={styles.kbd} aria-hidden>
            /
          </kbd>
        </label>
        <Filters filter={view.filter} onChange={onFilter} />
        <span className={`${styles.count} num`} title={tab.description}>
          {/* Phones get the short form; "150 of 343 coins" does not fit next to search and filters. */}
          {total > rows.length && layout !== "narrow" ? `${formatCount(rows.length)} of ${plural(total, "coin")}` : plural(total, "coin")}
          {layout !== "narrow" && <span className={styles.countNote}> · {formatCount(tracked)} in memory</span>}
        </span>
      </div>

      <div ref={scroll} className={styles.scroll} id="coin-table" role="tabpanel" aria-labelledby={`tab-${view.tab}`}>
        {rows.length === 0 ? (
          <Empty
            title={
              view.tab === "watchlist" && watchCount === 0
                ? "Your watchlist is empty"
                : filtered
                  ? "No coins match the filters"
                  : live
                    ? "Waiting for trades"
                    : "Nothing here yet"
            }
          >
            {view.tab === "watchlist" && watchCount === 0
              ? "Star a coin in any list, or paste mint addresses in Settings, Watchlist."
              : filtered
                ? "Loosen a filter or clear the search."
                : tab.description}
          </Empty>
        ) : (
          <table className={styles.table}>
            <caption className="visually-hidden">{tab.description}</caption>
            <colgroup>
              <col />
              {columns.map((column) => (
                <col key={column.id} style={{ width: column.width }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className={styles.coinHead}>
                  Coin
                </th>
                {columns.map((column) => {
                  const active = view.sort.key === column.sort;
                  return (
                    <th key={column.id} scope="col" aria-sort={active ? (view.sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                      <button
                        type="button"
                        className={styles.sort}
                        data-active={active}
                        onClick={() =>
                          onSort({
                            key: column.sort,
                            dir: active ? (view.sort.dir === "asc" ? "desc" : "asc") : firstDirection(column.sort),
                          })
                        }
                      >
                        {column.label}
                        {column.money && shownUnit === "sol" && <span className={styles.unit}>SOL</span>}
                        {active && (view.sort.dir === "desc" ? <ArrowDown size={12} aria-hidden /> : <ArrowUp size={12} aria-hidden />)}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.mint} className={styles.row} aria-selected={row.mint === selected} onClick={() => onSelect(row.mint)}>
                  <th scope="row" className={styles.coinCell}>
                    <span className={styles.coin}>
                      <WatchToggle watched={row.watched} name={coinLabel(row)} onToggle={() => onWatch(row.mint)} />
                      <CoinAvatar key={row.image ?? "none"} image={row.image} symbol={row.symbol} size={24} show={images} />
                      <button
                        type="button"
                        className={styles.open}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(row.mint);
                        }}
                      >
                        <CoinName symbol={row.symbol} name={row.name} mint={row.mint} />
                      </button>
                    </span>
                  </th>
                  {columns.map((column) => (
                    <td key={column.id}>
                      <Cell column={column} row={row} now={now} unit={unit} solUsd={solUsd} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
