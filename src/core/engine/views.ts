import { quoteToComplete } from "../market/curve.ts";
import { COIN_DECIMALS } from "../protocol/programs.ts";
import type { SortKey, TapeSettings, TokenFilter, ViewSettings } from "../settings.ts";
import type { Rates, Snapshot, StreamStatus, TokenDetail, TokenRow, TradeRow } from "../types.ts";
import { BUCKET_MS } from "./activity.ts";
import type { Engine } from "./engine.ts";
import type { TokenState } from "./state.ts";
import { poolQuoteAt } from "./state.ts";

const FIVE_MINUTES = 5 * 60_000;
const ONE_HOUR = 60 * 60_000;
const TABLE_LIMIT = 150;
const TAPE_LIMIT = 120;

export function tokenRow(engine: Engine, token: TokenState, now: number): TokenRow {
  const recent = token.activity.last(now, FIVE_MINUTES);
  const hour = token.activity.last(now, ONE_HOUR);
  const priceSol = engine.priceSol(token);
  const past = token.activity.priceAt(now - FIVE_MINUTES);
  const pool = token.pool ? engine.pools.get(token.pool) : undefined;
  const quoteBefore = pool ? poolQuoteAt(pool, now - FIVE_MINUTES) : null;
  const mcapSol = engine.mcapSol(token);
  return {
    mint: token.mint,
    name: token.name,
    symbol: token.symbol,
    image: token.image,
    launchedAt: token.launchedAt,
    firstSeenAt: token.firstSeenAt,
    phase: token.phase,
    progress: engine.progress(token),
    priceSol,
    mcapSol,
    mcapUsd: engine.quotes.toUsd(mcapSol),
    change5m: priceSol !== null && past !== null && past > 0 ? priceSol / past - 1 : null,
    volume5mSol: recent.volumeSol,
    volume1hSol: hour.volumeSol,
    trades5m: recent.buys + recent.sells,
    buys5m: recent.buys,
    sells5m: recent.sells,
    liquiditySol: pool ? engine.liquiditySol(pool) : null,
    liquidityChange5m: pool && pool.known && quoteBefore !== null && quoteBefore > 0 ? pool.quote / quoteBefore - 1 : null,
    lastTradeAt: token.lastTradeAt,
    quoteSymbol: engine.quotes.symbolOf(token.quoteMint),
    mayhem: token.mayhem,
    watched: engine.watchedTokens.has(token.mint),
    devSold: token.dev.boughtCoins > 0 ? Math.min(1, token.dev.soldCoins / token.dev.boughtCoins) : null,
  };
}

const tristate = (mode: "any" | "hide" | "only", value: boolean) => mode === "any" || (mode === "only" ? value : !value);

/** Cheap checks that need no window sums, so most coins are dropped before the expensive ones. */
function passesStatic(engine: Engine, token: TokenState, view: ViewSettings, now: number): boolean {
  const { tab, filter } = view;
  if (tab === "new" && token.launchedAt === null) return false;
  if (tab === "graduating" && token.phase !== "curve") return false;
  if (tab === "migrated" && token.phase !== "migrated") return false;
  if (tab === "watchlist" && !engine.watchedTokens.has(token.mint)) return false;
  if (tab === "hot" && token.trades === 0) return false;
  if (filter.maxAgeMinutes > 0 && (token.launchedAt === null || now - token.launchedAt > filter.maxAgeMinutes * 60_000)) return false;
  if (!tristate(filter.mayhem, token.mayhem)) return false;
  if (filter.quote !== "any") {
    const symbol = engine.quotes.symbolOf(token.quoteMint);
    const kind = symbol === "SOL" ? "sol" : symbol === "USDC" ? "usdc" : "other";
    if (kind !== filter.quote) return false;
  }
  const search = filter.search.trim().toLowerCase();
  if (search) {
    const haystack = `${token.name ?? ""} ${token.symbol ?? ""} ${token.mint}`.toLowerCase();
    if (!haystack.includes(search)) return false;
  }
  return true;
}

function passesRow(row: TokenRow, filter: TokenFilter, tab: ViewSettings["tab"], solUsd: number | null): boolean {
  const progress = row.progress * 100;
  if (tab !== "migrated" && (progress < filter.minProgress || progress > filter.maxProgress)) return false;
  if (tab === "graduating" && progress < 50 && filter.minProgress === 0) return false;
  if (filter.minMcapUsd > 0 && (row.mcapUsd === null || row.mcapUsd < filter.minMcapUsd)) return false;
  if (filter.maxMcapUsd > 0 && (row.mcapUsd === null || row.mcapUsd > filter.maxMcapUsd)) return false;
  if (filter.minVolume5mUsd > 0 && (solUsd === null || row.volume5mSol * solUsd < filter.minVolume5mUsd)) return false;
  if (filter.minTrades5m > 0 && row.trades5m < filter.minTrades5m) return false;
  if (!tristate(filter.devSold, row.devSold !== null && row.devSold >= 0.5)) return false;
  return true;
}

function sortValue(row: TokenRow, key: SortKey): number | null {
  switch (key) {
    case "age":
      return row.launchedAt ?? row.firstSeenAt;
    case "mcap":
      return row.mcapSol;
    case "change5m":
      return row.change5m;
    case "volume5m":
      return row.volume5mSol;
    case "volume1h":
      return row.volume1hSol;
    case "trades5m":
      return row.trades5m;
    case "progress":
      return row.progress;
    case "liquidity":
      return row.liquiditySol;
    case "liquidityChange":
      return row.liquidityChange5m;
    case "lastTrade":
      return row.lastTradeAt;
  }
}

export function sortRows(rows: TokenRow[], key: SortKey, dir: "asc" | "desc"): TokenRow[] {
  // "age ascending" means youngest first, which is the newest launch time.
  const sign: 1 | -1 = (key === "age" ? dir === "asc" : dir === "desc") ? -1 : 1;
  return rows.sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    if (left === right) return a.mint.localeCompare(b.mint);
    // Unknown values go last whichever way the column is sorted.
    if (left === null) return 1;
    if (right === null) return -1;
    return (left - right) * sign;
  });
}

export function tableRows(engine: Engine, view: ViewSettings, now: number): { rows: TokenRow[]; total: number } {
  const rows: TokenRow[] = [];
  for (const token of engine.tokens.values()) {
    if (!passesStatic(engine, token, view, now)) continue;
    const row = tokenRow(engine, token, now);
    if (passesRow(row, view.filter, view.tab, engine.quotes.solUsd)) rows.push(row);
  }
  sortRows(rows, view.sort.key, view.sort.dir);
  return { rows: rows.slice(0, TABLE_LIMIT), total: rows.length };
}

export function tapeRows(engine: Engine, tape: TapeSettings): TradeRow[] {
  const source = tape.scope === "watchlist" ? engine.tapeWatched : tape.minSol >= 1 ? engine.tapeLarge : engine.tapeAll;
  const out: TradeRow[] = [];
  for (const trade of source.values) {
    if (tape.side !== "all" && trade.side !== tape.side) continue;
    if (tape.minSol > 0 && (trade.valueSol ?? 0) < tape.minSol) continue;
    out.push(trade);
    if (out.length >= TAPE_LIMIT) break;
  }
  return out;
}

const COIN_UNIT = 10 ** COIN_DECIMALS;

export function tokenDetail(engine: Engine, mint: string, now: number): TokenDetail | null {
  const token = engine.tokens.get(mint);
  if (!token) return null;
  const pool = token.pool ? engine.pools.get(token.pool) : undefined;
  const decimals = engine.quotes.decimalsOf(token.quoteMint);
  const perQuote = engine.quoteInSol(token.quoteMint);
  const toComplete = token.curve && token.phase === "curve" ? quoteToComplete(token.curve) / 10 ** decimals : null;
  return {
    row: tokenRow(engine, token, now),
    creator: token.creator,
    launchSignature: token.launchSignature,
    bondingCurve: token.bondingCurve,
    uri: token.uri,
    description: token.description,
    links: token.links,
    quoteMint: token.quoteMint,
    supply: token.supply / COIN_UNIT,
    curve: token.curve
      ? {
          virtualToken: token.curve.virtualToken / COIN_UNIT,
          virtualQuote: token.curve.virtualQuote / 10 ** decimals,
          realToken: token.curve.realToken / COIN_UNIT,
          realQuote: token.curve.realQuote / 10 ** decimals,
          toCompleteSol: toComplete !== null && perQuote !== null && Number.isFinite(toComplete) ? toComplete * perQuote : null,
        }
      : null,
    pool: pool
      ? {
          address: pool.address,
          baseCoins: pool.base / COIN_UNIT,
          quoteAmount: pool.quote / 10 ** engine.quotes.decimalsOf(pool.quoteMint),
          liquiditySol: engine.liquiditySol(pool),
          tracked: engine.trackedPools.has(pool.address),
          updatedAt: pool.updatedAt,
        }
      : null,
    dev: token.creator ? { ...token.dev } : null,
    session: {
      trades: token.trades,
      buys: token.buys,
      sells: token.sells,
      volumeSol: token.volumeSol,
      traders: token.traders.size,
      highMcapSol: token.highMcapSol,
    },
    series: token.activity.buckets
      .filter((b) => b.close > 0)
      .map((b) => ({ t: b.start + BUCKET_MS, price: b.close, volumeSol: b.volumeSol, buySol: b.buySol })),
    trades: token.recent.values.slice(0, 40),
    happenings: [...token.happenings.values],
  };
}

export function buildSnapshot(engine: Engine, now: number, status: StreamStatus, selected: string | null): Snapshot {
  const rates = engine.meter.read(now);
  const launches: TokenRow[] = [];
  for (const mint of engine.launches.values.slice(0, 40)) {
    const token = engine.tokens.get(mint);
    if (token) launches.push(tokenRow(engine, token, now));
  }
  const fullRates: Rates = { ...rates, volume5mSol: engine.market.last(now, FIVE_MINUTES).volumeSol };
  return {
    at: now,
    status,
    solUsd: engine.quotes.solUsd,
    rates: fullRates,
    table: { ...tableRows(engine, engine.settings.view, now), tracked: engine.tokens.size },
    launches,
    tape: tapeRows(engine, engine.settings.tape),
    happenings: engine.happenings.values.slice(0, 60),
    alerts: { items: engine.alerts.log.values.slice(0, 100), fresh: engine.alerts.takeFresh() },
    pools: { tracked: engine.trackedPools.size, max: engine.settings.pools.maxTracked },
    detail: selected ? tokenDetail(engine, selected, now) : null,
  };
}
