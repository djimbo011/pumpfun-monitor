import { curvePrice, curveProgress, marketCap } from "../market/curve.ts";
import { effectiveQuote, poolLiquidity, poolPrice, reservesAfterTrade } from "../market/pool.ts";
import type {
  CompleteEvent,
  CreateEvent,
  MigrationEvent,
  PoolBuyEvent,
  PoolCreateEvent,
  PoolDepositEvent,
  PoolSellEvent,
  PoolWithdrawEvent,
  ProgramEvent,
  TradeEvent,
} from "../protocol/events.ts";
import { decodeLogs } from "../protocol/events.ts";
import { COIN_DECIMALS, DEFAULT_PUBKEY, NATIVE_MINT } from "../protocol/programs.ts";
import type { Settings } from "../settings.ts";
import type { Happening, HappeningKind, TradeRow } from "../types.ts";
import { Activity } from "./activity.ts";
import { Alerts } from "./alerts.ts";
import { QuoteBook } from "./quotes.ts";
import { RecentSet, Ring } from "./ring.ts";
import type { PoolState, TokenState } from "./state.ts";
import { TRADERS_CAP, newPool, newToken, recordPoolReserves } from "./state.ts";

/** One transaction as delivered by `logsSubscribe` (or the relay, which keeps only event lines). */
export interface TxLogs {
  signature: string;
  slot: number;
  logs: readonly string[];
  err?: unknown;
}

const COIN_UNIT = 10 ** COIN_DECIMALS;
const LARGE_TRADE_SOL = 1;
const IDLE_TOKEN_MS = 20 * 60_000;
const MAX_TOKENS = 6_000;
const IDLE_POOL_MS = 60 * 60_000;

const normalizeQuote = (mint: string | undefined) => (!mint || mint === DEFAULT_PUBKEY ? NATIVE_MINT : mint);

/** Samples kept per second for the delay median; at 50+ trades a second that is plenty. */
const DELAY_SAMPLES_PER_SECOND = 32;

interface MeterSlot {
  tx: number;
  trades: number;
  /** How long after its block time each trade arrived, in ms. */
  delays: number[];
}

/** Counts events per second over the last minute, plus timestamps of rare events. */
class Meter {
  private readonly perSecond = new Map<number, MeterSlot>();
  private launches: number[] = [];
  private migrations: number[] = [];

  private second(now: number) {
    const key = Math.floor(now / 1000);
    let slot = this.perSecond.get(key);
    if (!slot) {
      slot = { tx: 0, trades: 0, delays: [] };
      this.perSecond.set(key, slot);
      for (const old of this.perSecond.keys()) if (old < key - 60) this.perSecond.delete(old);
    }
    return slot;
  }

  tx(now: number) {
    this.second(now).tx++;
  }

  /** `blockTime` is the on-chain clock of the trade, so `now - blockTime` is the delivery delay. */
  trade(now: number, blockTime: number) {
    const slot = this.second(now);
    slot.trades++;
    if (slot.delays.length < DELAY_SAMPLES_PER_SECOND) slot.delays.push(now - blockTime);
  }

  launch(at: number) {
    this.launches.push(at);
  }

  migration(at: number) {
    this.migrations.push(at);
  }

  read(now: number) {
    const from = Math.floor(now / 1000) - 10;
    let tx = 0;
    let trades = 0;
    const delays: number[] = [];
    for (const [key, slot] of this.perSecond) {
      if (key > from && key <= from + 10) {
        tx += slot.tx;
        trades += slot.trades;
        delays.push(...slot.delays);
      }
    }
    this.launches = this.launches.filter((t) => t > now - 5 * 60_000);
    this.migrations = this.migrations.filter((t) => t > now - 60 * 60_000);
    delays.sort((a, b) => a - b);
    return {
      txPerSecond: tx / 10,
      tradesPerSecond: trades / 10,
      launchesPerMinute: this.launches.length / 5,
      migrationsLastHour: this.migrations.length,
      // Block times have one-second resolution, so a single sample can be off by up to a second.
      delayMs: delays.length === 0 ? null : Math.max(0, delays[Math.floor(delays.length / 2)]!),
    };
  }

  clear() {
    this.perSecond.clear();
    this.launches = [];
    this.migrations = [];
  }
}

/**
 * The monitoring engine. It turns decoded pump and PumpSwap events into per-coin and per-pool
 * state, keeps the feeds, and asks `Alerts` to evaluate rules. It does no I/O and has no clock:
 * callers pass `now`, which is wall time when live and recording time during a replay.
 */
export class Engine {
  readonly quotes = new QuoteBook();
  readonly tokens = new Map<string, TokenState>();
  readonly pools = new Map<string, PoolState>();
  readonly alerts: Alerts;
  readonly tapeAll = new Ring<TradeRow>(1_500);
  readonly tapeLarge = new Ring<TradeRow>(500);
  readonly tapeWatched = new Ring<TradeRow>(500);
  readonly launches = new Ring<string>(100);
  readonly happenings = new Ring<Happening>(150);
  readonly market = new Activity();
  readonly meter = new Meter();
  settings: Settings;
  watchedTokens = new Set<string>();
  watchedWallets = new Map<string, string | null>();
  /** Pools with a live log subscription, maintained by the stream layer. */
  trackedPools = new Set<string>();
  /** Pools seen in trades but not yet mapped to a coin, with hit counts (for the pool scout). */
  readonly unknownPools = new Map<string, number>();
  private readonly seen = new RecentSet(30_000);
  private sequence = 0;

  constructor(settings: Settings) {
    this.settings = settings;
    this.alerts = new Alerts(settings.alerts, settings.watchlist);
    this.configure(settings);
  }

  configure(settings: Settings): void {
    this.settings = settings;
    this.watchedTokens = new Set(settings.watchlist.tokens.map((t) => t.mint));
    this.watchedWallets = new Map(settings.watchlist.wallets.map((w) => [w.address, w.label?.trim() || null]));
    this.alerts.configure(settings.alerts, settings.watchlist);
  }

  reset(): void {
    this.tokens.clear();
    this.pools.clear();
    this.unknownPools.clear();
    this.seen.clear();
    this.tapeAll.clear();
    this.tapeLarge.clear();
    this.tapeWatched.clear();
    this.launches.clear();
    this.happenings.clear();
    this.market.buckets.length = 0;
    this.meter.clear();
    this.alerts.clear();
  }

  /** Applies one transaction. Failed and already-seen transactions are skipped. */
  ingest(tx: TxLogs, now: number): void {
    if (tx.err !== null && tx.err !== undefined) return;
    if (!this.seen.add(tx.signature)) return;
    const events = decodeLogs(tx.logs);
    if (events.length === 0) return;
    this.meter.tx(now);
    events.forEach((event, index) => this.apply(event, tx, index, now));
  }

  private apply(event: ProgramEvent, tx: TxLogs, index: number, now: number): void {
    switch (event.kind) {
      case "create":
        return this.onCreate(event, tx, now);
      case "trade":
        return this.onCurveTrade(event, tx, index, now);
      case "complete":
        return this.onComplete(event, tx, now);
      case "migration":
        return this.onMigration(event, tx, now);
      case "poolCreate":
        return this.onPoolCreate(event, now);
      case "poolBuy":
      case "poolSell":
        return this.onPoolTrade(event, tx, index, now);
      case "poolDeposit":
      case "poolWithdraw":
        return this.onPoolLiquidity(event, tx, now);
    }
  }

  token(mint: string, now: number): TokenState {
    let token = this.tokens.get(mint);
    if (!token) {
      token = newToken(mint, now);
      this.tokens.set(mint, token);
    }
    return token;
  }

  private ensurePool(address: string, mint: string, quoteMint: string, now: number): PoolState {
    let pool = this.pools.get(address);
    if (!pool) {
      pool = newPool(address, mint, normalizeQuote(quoteMint), now);
      this.pools.set(address, pool);
      this.unknownPools.delete(address);
    }
    return pool;
  }

  // Valuation

  /** Price of one whole coin in SOL, following its quote asset (up to two pump-coin hops). */
  priceSol(token: TokenState, depth = 0): number | null {
    if (token.priceQuote === null) return null;
    const perQuote = this.quoteInSol(token.quoteMint, depth);
    return perQuote === null ? null : token.priceQuote * perQuote;
  }

  /** Value of one whole unit of a quote asset in SOL. */
  quoteInSol(mint: string, depth = 0): number | null {
    if (mint === NATIVE_MINT) return 1;
    const viaUsd = this.quotes.usdQuoteToSol(mint, 1);
    if (viaUsd !== null) return viaUsd;
    const quoteToken = depth < 2 ? this.tokens.get(mint) : undefined;
    return quoteToken ? this.priceSol(quoteToken, depth + 1) : null;
  }

  mcapSol(token: TokenState): number | null {
    const price = this.priceSol(token);
    return price === null ? null : marketCap(price, token.supply);
  }

  progress(token: TokenState): number {
    if (token.phase !== "curve") return 1;
    return token.curve ? curveProgress(token.curve.realToken, token.initialRealToken) : 0;
  }

  liquiditySol(pool: PoolState): number | null {
    if (!pool.known) return null;
    const perQuote = this.quoteInSol(pool.quoteMint);
    return perQuote === null ? null : poolLiquidity(pool, this.quotes.decimalsOf(pool.quoteMint)) * perQuote;
  }

  // Bonding curve events

  private onCreate(e: CreateEvent, tx: TxLogs, now: number): void {
    const at = e.timestamp * 1000;
    const token = this.token(e.mint, now);
    token.name = e.name;
    token.symbol = e.symbol;
    token.uri = e.uri;
    if (token.metadata === "missing") token.metadata = "basic";
    token.creator = e.creator;
    token.bondingCurve = e.bondingCurve;
    token.launchedAt = at;
    token.launchSignature = tx.signature;
    token.quoteMint = normalizeQuote(e.quoteMint);
    token.mayhem = e.isMayhemMode ?? false;
    token.supply = e.tokenTotalSupply;
    token.initialRealToken = e.realTokenReserves;
    token.curve = {
      virtualToken: e.virtualTokenReserves,
      virtualQuote: e.virtualQuoteReserves ?? e.virtualSolReserves,
      realToken: e.realTokenReserves,
      realQuote: 0,
    };
    token.priceQuote = curvePrice(token.curve, this.quotes.decimalsOf(token.quoteMint));
    token.lastActiveAt = now;
    this.quotes.note(token.quoteMint);
    this.launches.push(token.mint);
    this.meter.launch(at);
    this.addHappening("launch", token, at, tx.signature, null, null, e.user);
    this.alerts.onLaunch(token, at);
  }

  private onCurveTrade(e: TradeEvent, tx: TxLogs, index: number, now: number): void {
    const at = e.timestamp * 1000;
    const token = this.token(e.mint, now);
    // A curve trade delivered after the migration (out of order) must not overwrite pool state.
    if (token.phase === "migrated") return;
    token.quoteMint = normalizeQuote(e.quoteMint);
    if (e.creator && !token.creator) token.creator = e.creator;
    if (e.mayhemMode) token.mayhem = true;
    this.quotes.note(token.quoteMint);

    const decimals = this.quotes.decimalsOf(token.quoteMint);
    const progressBefore = this.progress(token);
    token.curve = {
      virtualToken: e.virtualTokenReserves,
      virtualQuote: e.virtualQuoteReserves ?? e.virtualSolReserves,
      realToken: e.realTokenReserves,
      realQuote: e.realQuoteReserves ?? e.realSolReserves,
    };
    token.priceQuote = curvePrice(token.curve, decimals);
    const progressAfter = this.progress(token);

    // SOL-paired coins report the SOL amount in both fields; other pairs leave `solAmount` at 0.
    const quoteAmount = (token.quoteMint === NATIVE_MINT ? e.solAmount : (e.quoteAmount ?? 0)) / 10 ** decimals;
    const trade = this.makeTrade(token, tx, index, at, "curve", e.isBuy ? "buy" : "sell", e.user, e.tokenAmount / COIN_UNIT, quoteAmount);
    this.recordTrade(token, trade, now);
    this.alerts.onTrade(token, trade, progressBefore, progressAfter, now);
  }

  private onComplete(e: CompleteEvent, tx: TxLogs, now: number): void {
    const at = e.timestamp * 1000;
    const token = this.token(e.mint, now);
    if (token.phase === "curve") token.phase = "complete";
    if (token.curve) token.curve.realToken = 0;
    token.lastActiveAt = now;
    this.addHappening("complete", token, at, tx.signature, null, null, e.user);
  }

  private onMigration(e: MigrationEvent, tx: TxLogs, now: number): void {
    const at = e.timestamp * 1000;
    const token = this.token(e.mint, now);
    token.phase = "migrated";
    token.pool = e.pool;
    token.lastActiveAt = now;
    const pool = this.ensurePool(e.pool, token.mint, normalizeQuote(e.quoteMint), now);
    if (!pool.known) {
      // No CreatePoolEvent in this transaction: the pool holds what left the curve, minus the
      // migration fee on SOL-paired coins.
      const fee = pool.quoteMint === NATIVE_MINT ? e.poolMigrationFee : 0;
      recordPoolReserves(pool, e.mintAmount, Math.max(0, e.solAmount - fee), at);
    }
    pool.lastTradeAt = at;
    token.priceQuote = poolPrice(pool, this.quotes.decimalsOf(pool.quoteMint));
    const liquidity = this.liquiditySol(pool);
    this.meter.migration(at);
    this.addHappening("migration", token, at, tx.signature, liquidity, pool.address, e.user);
    this.alerts.onMigration(token, at, liquidity, tx.signature);
  }

  // PumpSwap events

  private onPoolCreate(e: PoolCreateEvent, now: number): void {
    const pool = this.ensurePool(e.pool, e.baseMint, e.quoteMint, now);
    recordPoolReserves(pool, e.poolBaseAmount, e.poolQuoteAmount, e.timestamp * 1000);
  }

  private onPoolTrade(e: PoolBuyEvent | PoolSellEvent, tx: TxLogs, index: number, now: number): void {
    const pool = this.pools.get(e.pool);
    if (!pool) {
      if (this.unknownPools.size < 5_000 || this.unknownPools.has(e.pool)) {
        this.unknownPools.set(e.pool, (this.unknownPools.get(e.pool) ?? 0) + 1);
      }
      return;
    }
    const at = e.timestamp * 1000;
    const token = this.token(pool.mint, now);
    token.phase = "migrated";
    token.pool = pool.address;
    token.quoteMint = pool.quoteMint;
    const decimals = this.quotes.decimalsOf(pool.quoteMint);
    const side = e.kind === "poolBuy" ? "buy" : "sell";
    const before = { base: e.poolBaseTokenReserves, quote: effectiveQuote(e.poolQuoteTokenReserves, e.virtualQuoteReserves) };
    const baseAmount = e.kind === "poolBuy" ? e.baseAmountOut : e.baseAmountIn;
    const swapQuote = e.kind === "poolBuy" ? e.quoteAmountIn : e.quoteAmountOut;
    const toPool = e.kind === "poolBuy" ? e.quoteAmountIn + e.lpFee : e.quoteAmountOut - e.lpFee;
    const after = reservesAfterTrade(before, side, baseAmount, toPool);
    recordPoolReserves(pool, after.base, after.quote, at);
    pool.virtualQuote = e.virtualQuoteReserves ?? pool.virtualQuote;
    pool.lastTradeAt = at;
    token.priceQuote = poolPrice(after, decimals);
    if (e.coinCreator && !token.creator) token.creator = e.coinCreator;

    const trade = this.makeTrade(token, tx, index, at, "pool", side, e.user, baseAmount / COIN_UNIT, swapQuote / 10 ** decimals);
    this.recordTrade(token, trade, now);
    this.alerts.onTrade(token, trade, 1, 1, now);
    this.alerts.onPoolUpdate(token, pool, at, tx.signature);
  }

  private onPoolLiquidity(e: PoolDepositEvent | PoolWithdrawEvent, tx: TxLogs, now: number): void {
    const pool = this.pools.get(e.pool);
    if (!pool) return;
    const at = e.timestamp * 1000;
    const token = this.token(pool.mint, now);
    // Liquidity events report raw vault balances before the deposit or withdrawal; the effective
    // quote side adds the pool's virtual quote reserves, last seen in a trade or account read.
    const deposit = e.kind === "poolDeposit";
    const base = e.poolBaseTokenReserves + (deposit ? e.baseAmountIn : -e.baseAmountOut);
    const vault = e.poolQuoteTokenReserves + (deposit ? e.quoteAmountIn : -e.quoteAmountOut);
    recordPoolReserves(pool, Math.max(0, base), effectiveQuote(Math.max(0, vault), pool.virtualQuote), at);
    const moved = (deposit ? e.quoteAmountIn : e.quoteAmountOut) / 10 ** this.quotes.decimalsOf(pool.quoteMint);
    const perQuote = this.quoteInSol(pool.quoteMint);
    this.addHappening(deposit ? "deposit" : "withdraw", token, at, tx.signature, perQuote === null ? null : 2 * moved * perQuote, pool.address, e.user);
    this.alerts.onPoolUpdate(token, pool, at, tx.signature);
  }

  // Shared

  private makeTrade(
    token: TokenState,
    tx: TxLogs,
    index: number,
    at: number,
    venue: TradeRow["venue"],
    side: TradeRow["side"],
    trader: string,
    coins: number,
    quoteAmount: number,
  ): TradeRow {
    const perQuote = this.quoteInSol(token.quoteMint);
    return {
      id: `${tx.signature}:${index}`,
      signature: tx.signature,
      at,
      mint: token.mint,
      symbol: token.symbol,
      venue,
      side,
      trader,
      traderLabel: this.watchedWallets.get(trader) ?? null,
      coins,
      quoteAmount,
      quoteSymbol: this.quotes.symbolOf(token.quoteMint),
      valueSol: perQuote === null ? null : quoteAmount * perQuote,
      mcapSol: this.mcapSol(token),
      isDev: token.creator !== null && trader === token.creator,
    };
  }

  private recordTrade(token: TokenState, trade: TradeRow, now: number): void {
    if (trade.isDev) {
      if (trade.side === "buy") token.dev.boughtCoins += trade.coins;
      else {
        token.dev.soldCoins += trade.coins;
        token.dev.lastSellAt = trade.at;
      }
    }
    token.trades++;
    if (trade.side === "buy") token.buys++;
    else token.sells++;
    const value = trade.valueSol ?? 0;
    token.volumeSol += value;
    token.lastTradeAt = Math.max(token.lastTradeAt ?? 0, trade.at);
    token.lastActiveAt = now;
    if (token.traders.size < TRADERS_CAP) token.traders.add(trade.trader);
    const price = this.priceSol(token) ?? 0;
    token.activity.add(trade.at, trade.side, value, price);
    if (trade.mcapSol !== null) token.highMcapSol = Math.max(token.highMcapSol ?? 0, trade.mcapSol);
    token.recent.push(trade);
    this.market.add(trade.at, trade.side, value, 0);
    this.tapeAll.push(trade);
    if (value >= LARGE_TRADE_SOL) this.tapeLarge.push(trade);
    if (this.watchedTokens.has(token.mint) || this.watchedWallets.has(trade.trader)) this.tapeWatched.push(trade);
    this.meter.trade(now, trade.at);
  }

  private addHappening(
    kind: HappeningKind,
    token: TokenState,
    at: number,
    signature: string | null,
    valueSol: number | null,
    pool: string | null,
    actor: string | null,
  ): void {
    const item: Happening = { id: `h${++this.sequence}`, at, kind, mint: token.mint, symbol: token.symbol, signature, valueSol, pool, actor };
    token.happenings.push(item);
    if (kind !== "launch") this.happenings.push(item);
  }

  // State fed by account reads

  /** Pool state read from accounts: vault balances and the pool's signed virtual quote reserves. */
  seedPool(address: string, mint: string, quoteMint: string, vaultBase: number, vaultQuote: number, virtualQuote: number, now: number): void {
    const pool = this.ensurePool(address, mint, quoteMint, now);
    pool.virtualQuote = virtualQuote;
    recordPoolReserves(pool, vaultBase, effectiveQuote(vaultQuote, virtualQuote), now);
    const token = this.token(mint, now);
    token.phase = "migrated";
    token.pool = address;
    token.quoteMint = pool.quoteMint;
    token.priceQuote = poolPrice(pool, this.quotes.decimalsOf(pool.quoteMint));
    pool.lastTradeAt ??= now;
  }

  seedCurve(
    mint: string,
    state: {
      virtualToken: number;
      virtualQuote: number;
      realToken: number;
      realQuote: number;
      supply: number;
      complete: boolean;
      creator: string;
      mayhem: boolean;
      quoteMint: string;
    },
    now: number,
  ): void {
    const token = this.token(mint, now);
    if (token.phase === "migrated") return;
    token.curve = { virtualToken: state.virtualToken, virtualQuote: state.virtualQuote, realToken: state.realToken, realQuote: state.realQuote };
    token.supply = state.supply;
    token.creator ??= state.creator;
    token.mayhem = state.mayhem;
    token.quoteMint = normalizeQuote(state.quoteMint);
    if (state.complete) token.phase = "complete";
    token.priceQuote = curvePrice(token.curve, this.quotes.decimalsOf(token.quoteMint));
  }

  applyMetadata(mint: string, data: { name?: string; symbol?: string; uri?: string }): void {
    const token = this.tokens.get(mint);
    if (!token) return;
    token.name ??= data.name ?? null;
    token.symbol ??= data.symbol ?? null;
    token.uri ??= data.uri ?? null;
    if (token.metadata === "missing") token.metadata = token.name || token.symbol ? "basic" : "failed";
  }

  applyUriJson(mint: string, data: { image: string | null; description: string | null; links: TokenState["links"] } | null): void {
    const token = this.tokens.get(mint);
    if (!token) return;
    if (!data) {
      token.metadata = "failed";
      return;
    }
    token.image = data.image;
    token.description = data.description;
    token.links = data.links;
    token.metadata = "full";
  }

  // Housekeeping

  /** Pools that should stream live: watched coins first, then the most recently active. */
  desiredPools(): string[] {
    const max = this.settings.pools.maxTracked;
    const watched: string[] = [];
    const others: PoolState[] = [];
    for (const pool of this.pools.values()) {
      if (this.watchedTokens.has(pool.mint)) watched.push(pool.address);
      else others.push(pool);
    }
    others.sort((a, b) => (b.lastTradeAt ?? b.updatedAt) - (a.lastTradeAt ?? a.updatedAt));
    return [...watched, ...others.map((p) => p.address)].slice(0, Math.max(max, watched.length));
  }

  /** Drops idle coins and pools so memory stays flat over long sessions. */
  prune(now: number, keep: ReadonlySet<string> = new Set()): void {
    const launches = new Set(this.launches.values);
    const protectedMint = (mint: string) => this.watchedTokens.has(mint) || launches.has(mint) || keep.has(mint);
    for (const [mint, token] of this.tokens) {
      token.activity.prune(now);
      if (now - token.lastActiveAt > IDLE_TOKEN_MS && !protectedMint(mint) && !(token.pool && this.pools.has(token.pool))) {
        this.tokens.delete(mint);
      }
    }
    if (this.tokens.size > MAX_TOKENS) {
      const idle = [...this.tokens.values()].filter((t) => !protectedMint(t.mint)).sort((a, b) => a.lastActiveAt - b.lastActiveAt);
      for (const token of idle.slice(0, this.tokens.size - MAX_TOKENS)) this.tokens.delete(token.mint);
    }
    const desired = new Set(this.desiredPools());
    for (const [address, pool] of this.pools) {
      if (!desired.has(address) && now - (pool.lastTradeAt ?? pool.updatedAt) > IDLE_POOL_MS && !this.watchedTokens.has(pool.mint)) {
        this.pools.delete(address);
      }
    }
    this.market.prune(now);
  }
}
