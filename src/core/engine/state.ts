import type { CurveReserves } from "../market/curve.ts";
import { DEFAULT_INITIAL_REAL_TOKEN_RESERVES, DEFAULT_TOKEN_SUPPLY, NATIVE_MINT } from "../protocol/programs.ts";
import type { Happening, Phase, TradeRow } from "../types.ts";
import { Activity } from "./activity.ts";
import { Ring } from "./ring.ts";

export const TRADERS_CAP = 5_000;

export interface TokenState {
  mint: string;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  image: string | null;
  description: string | null;
  links: { website: string | null; twitter: string | null; telegram: string | null };
  /** Whether name, symbol and URI are known, and whether the URI's JSON was loaded. */
  metadata: "missing" | "basic" | "full" | "failed";
  creator: string | null;
  bondingCurve: string | null;
  launchedAt: number | null;
  launchSignature: string | null;
  firstSeenAt: number;
  lastActiveAt: number;
  quoteMint: string;
  mayhem: boolean;
  supply: number;
  initialRealToken: number;
  curve: CurveReserves | null;
  phase: Phase;
  pool: string | null;
  /** Latest price in quote units per coin. */
  priceQuote: number | null;
  activity: Activity;
  trades: number;
  buys: number;
  sells: number;
  volumeSol: number;
  traders: Set<string>;
  lastTradeAt: number | null;
  highMcapSol: number | null;
  dev: { boughtCoins: number; soldCoins: number; lastSellAt: number | null };
  recent: Ring<TradeRow>;
  happenings: Ring<Happening>;
}

export function newToken(mint: string, now: number): TokenState {
  return {
    mint,
    name: null,
    symbol: null,
    uri: null,
    image: null,
    description: null,
    links: { website: null, twitter: null, telegram: null },
    metadata: "missing",
    creator: null,
    bondingCurve: null,
    launchedAt: null,
    launchSignature: null,
    firstSeenAt: now,
    lastActiveAt: now,
    quoteMint: NATIVE_MINT,
    mayhem: false,
    supply: DEFAULT_TOKEN_SUPPLY,
    initialRealToken: DEFAULT_INITIAL_REAL_TOKEN_RESERVES,
    curve: null,
    phase: "curve",
    pool: null,
    priceQuote: null,
    activity: new Activity(),
    trades: 0,
    buys: 0,
    sells: 0,
    volumeSol: 0,
    traders: new Set(),
    lastTradeAt: null,
    highMcapSol: null,
    dev: { boughtCoins: 0, soldCoins: 0, lastSellAt: null },
    recent: new Ring(50),
    happenings: new Ring(20),
  };
}

export const POOL_HISTORY_BUCKET_MS = 30_000;

export interface PoolState {
  address: string;
  mint: string;
  quoteMint: string;
  /** Effective reserves in base units. */
  base: number;
  quote: number;
  /** Signed offset between the quote vault balance and the effective quote reserves. */
  virtualQuote: number;
  /** False until the first event or account read gives real reserves. */
  known: boolean;
  updatedAt: number;
  lastTradeAt: number | null;
  /** Quote reserve sampled every 30 seconds for the last hour, oldest first. */
  history: { start: number; quote: number }[];
}

export function newPool(address: string, mint: string, quoteMint: string, now: number): PoolState {
  return { address, mint, quoteMint, base: 0, quote: 0, virtualQuote: 0, known: false, updatedAt: now, lastTradeAt: null, history: [] };
}

export function recordPoolReserves(pool: PoolState, base: number, quote: number, at: number): void {
  pool.base = base;
  pool.quote = quote;
  pool.known = true;
  pool.updatedAt = Math.max(pool.updatedAt, at);
  const start = Math.floor(at / POOL_HISTORY_BUCKET_MS) * POOL_HISTORY_BUCKET_MS;
  const last = pool.history[pool.history.length - 1];
  if (last && last.start === start) last.quote = quote;
  else if (!last || last.start < start) pool.history.push({ start, quote });
  const cutoff = at - 60 * 60_000;
  while (pool.history.length > 0 && pool.history[0]!.start < cutoff) pool.history.shift();
}

/** Quote reserve as it stood at `time`, from the 30-second samples. */
export function poolQuoteAt(pool: PoolState, time: number): number | null {
  for (let i = pool.history.length - 1; i >= 0; i--) {
    if (pool.history[i]!.start <= time) return pool.history[i]!.quote;
  }
  return pool.history[0]?.quote ?? null;
}
