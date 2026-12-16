import type { AlertRuleId } from "./settings.ts";

/** Data the engine worker sends to the UI. Plain objects only: it crosses postMessage. */

export type Phase = "curve" | "complete" | "migrated";
export type Side = "buy" | "sell";
export type Venue = "curve" | "pool";

export interface TokenRow {
  mint: string;
  name: string | null;
  symbol: string | null;
  image: string | null;
  /** Block time of the CreateEvent, or null when the coin launched before the stream started. */
  launchedAt: number | null;
  firstSeenAt: number;
  phase: Phase;
  /** Bonding curve progress from 0 to 1 (1 once complete). */
  progress: number;
  priceSol: number | null;
  mcapSol: number | null;
  mcapUsd: number | null;
  /** Price change over five minutes as a ratio: 0.12 is +12%. */
  change5m: number | null;
  volume5mSol: number;
  volume1hSol: number;
  trades5m: number;
  buys5m: number;
  sells5m: number;
  liquiditySol: number | null;
  liquidityChange5m: number | null;
  lastTradeAt: number | null;
  quoteSymbol: string;
  mayhem: boolean;
  watched: boolean;
  /** Share of the coins the creator bought in this session that they sold since, 0 to 1. */
  devSold: number | null;
}

export interface TradeRow {
  id: string;
  signature: string;
  at: number;
  mint: string;
  symbol: string | null;
  venue: Venue;
  side: Side;
  trader: string;
  traderLabel: string | null;
  coins: number;
  quoteAmount: number;
  quoteSymbol: string;
  valueSol: number | null;
  mcapSol: number | null;
  isDev: boolean;
}

export type HappeningKind = "launch" | "complete" | "migration" | "deposit" | "withdraw";

export interface Happening {
  id: string;
  at: number;
  kind: HappeningKind;
  mint: string;
  symbol: string | null;
  signature: string | null;
  valueSol: number | null;
  pool: string | null;
  actor: string | null;
}

export interface AlertItem {
  id: string;
  at: number;
  rule: AlertRuleId;
  mint: string | null;
  symbol: string | null;
  title: string;
  detail: string;
  signature: string | null;
}

export interface PricePoint {
  t: number;
  price: number;
  volumeSol: number;
  buySol: number;
}

export interface TokenDetail {
  row: TokenRow;
  creator: string | null;
  launchSignature: string | null;
  bondingCurve: string | null;
  uri: string | null;
  description: string | null;
  links: { website: string | null; twitter: string | null; telegram: string | null };
  quoteMint: string;
  supply: number;
  curve: {
    virtualToken: number;
    virtualQuote: number;
    realToken: number;
    realQuote: number;
    /** Quote still needed to buy out the curve, valued in SOL. */
    toCompleteSol: number | null;
  } | null;
  pool: {
    address: string;
    baseCoins: number;
    quoteAmount: number;
    liquiditySol: number | null;
    tracked: boolean;
    updatedAt: number;
  } | null;
  dev: { boughtCoins: number; soldCoins: number; lastSellAt: number | null } | null;
  session: { trades: number; buys: number; sells: number; volumeSol: number; traders: number; highMcapSol: number | null };
  series: PricePoint[];
  trades: TradeRow[];
  happenings: Happening[];
}

export type StreamState = "connecting" | "live" | "reconnecting" | "offline" | "replaying" | "finished";

export interface StreamStatus {
  kind: "rpc" | "replay";
  label: string;
  endpoint: string;
  state: StreamState;
  since: number;
  reconnects: number;
  /** Interruptions after the first connection, and the slots they skipped. */
  gaps: number;
  missedSlots: number;
  lastEventAt: number | null;
  lastSlot: number | null;
  subscriptions: number;
  error: string | null;
  replay: { position: number; duration: number; speed: number; paused: boolean } | null;
}

export interface Rates {
  txPerSecond: number;
  tradesPerSecond: number;
  launchesPerMinute: number;
  volume5mSol: number;
  migrationsLastHour: number;
  /** Median time from a trade's block to its arrival here over the last 10 s; null without trades. */
  delayMs: number | null;
}

export interface Snapshot {
  at: number;
  status: StreamStatus;
  solUsd: number | null;
  rates: Rates;
  table: { rows: TokenRow[]; total: number; tracked: number };
  launches: TokenRow[];
  tape: TradeRow[];
  happenings: Happening[];
  alerts: { items: AlertItem[]; fresh: AlertItem[] };
  pools: { tracked: number; max: number };
  detail: TokenDetail | null;
}
