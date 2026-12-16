/**
 * Everything the user can configure. The UI persists this object in localStorage and sends it
 * to the engine worker whenever it changes. `normalizeSettings` repairs stored values from older
 * versions or hand-edited imports, so the engine can trust every field.
 */

export type Unit = "usd" | "sol";
export type ViewTab = "hot" | "new" | "graduating" | "migrated" | "watchlist";
export type SortKey = "age" | "mcap" | "change5m" | "volume5m" | "volume1h" | "trades5m" | "progress" | "liquidity" | "liquidityChange" | "lastTrade";
export type SortDir = "asc" | "desc";
export type Tristate = "any" | "hide" | "only";

export interface TokenFilter {
  search: string;
  /** Market cap bounds in USD; 0 means no bound. */
  minMcapUsd: number;
  maxMcapUsd: number;
  minVolume5mUsd: number;
  /** Bonding curve progress bounds in percent. */
  minProgress: number;
  maxProgress: number;
  /** Only coins launched in the last N minutes; 0 means any age. */
  maxAgeMinutes: number;
  minTrades5m: number;
  quote: "any" | "sol" | "usdc" | "other";
  mayhem: Tristate;
  devSold: Tristate;
}

export interface ViewSettings {
  tab: ViewTab;
  sort: { key: SortKey; dir: SortDir };
  filter: TokenFilter;
}

export interface TapeSettings {
  /** Smallest trade shown, in SOL. */
  minSol: number;
  side: "all" | "buy" | "sell";
  scope: "all" | "watchlist";
}

export interface WatchedToken {
  mint: string;
  label?: string;
  addedAt: number;
}

export interface WatchedWallet {
  address: string;
  label?: string;
  addedAt: number;
}

export interface Watchlist {
  tokens: WatchedToken[];
  wallets: WatchedWallet[];
}

export type AlertScope = "all" | "watchlist";

export interface AlertRules {
  /** Minimum seconds between two alerts of the same rule for the same coin. */
  cooldownSeconds: number;
  volumeSpike: { enabled: boolean; scope: AlertScope; windowSeconds: number; minSol: number; multiple: number; baselineMinutes: number };
  tradeBurst: { enabled: boolean; scope: AlertScope; windowSeconds: number; minTrades: number };
  largeTrade: { enabled: boolean; scope: AlertScope; minSol: number };
  devSell: { enabled: boolean; scope: AlertScope; minPercent: number };
  nearGraduation: { enabled: boolean; scope: AlertScope; progress: number };
  migration: { enabled: boolean; scope: AlertScope };
  liquidityDrop: { enabled: boolean; scope: AlertScope; percent: number; windowMinutes: number };
  walletTrade: { enabled: boolean; minSol: number };
  launchMatch: { enabled: boolean; keywords: string[]; watchedCreators: boolean };
}

export type AlertRuleId = Exclude<keyof AlertRules, "cooldownSeconds">;

export interface RpcSource {
  kind: "rpc";
  wsUrl: string;
  httpUrl: string;
  label: string;
}

export interface ReplaySource {
  kind: "replay";
  url: string;
  speed: number;
}

export type SourceConfig = RpcSource | ReplaySource;

export interface Settings {
  version: 1;
  source: SourceConfig;
  unit: Unit;
  view: ViewSettings;
  tape: TapeSettings;
  watchlist: Watchlist;
  alerts: AlertRules;
  notifications: { browser: boolean; sound: boolean };
  pools: { maxTracked: number; scout: boolean };
  images: boolean;
  ipfsGateway: string;
}

export const DEFAULT_FILTER: TokenFilter = {
  search: "",
  minMcapUsd: 0,
  maxMcapUsd: 0,
  minVolume5mUsd: 0,
  minProgress: 0,
  maxProgress: 100,
  maxAgeMinutes: 0,
  minTrades5m: 0,
  quote: "any",
  mayhem: "any",
  devSold: "any",
};

export const TAB_SORT: Record<ViewTab, { key: SortKey; dir: SortDir }> = {
  hot: { key: "volume5m", dir: "desc" },
  new: { key: "age", dir: "asc" },
  graduating: { key: "progress", dir: "desc" },
  migrated: { key: "liquidity", dir: "desc" },
  watchlist: { key: "lastTrade", dir: "desc" },
};

export const DEFAULT_ALERTS: AlertRules = {
  cooldownSeconds: 120,
  volumeSpike: { enabled: true, scope: "all", windowSeconds: 60, minSol: 25, multiple: 4, baselineMinutes: 10 },
  tradeBurst: { enabled: true, scope: "all", windowSeconds: 30, minTrades: 60 },
  largeTrade: { enabled: true, scope: "all", minSol: 15 },
  devSell: { enabled: true, scope: "watchlist", minPercent: 50 },
  nearGraduation: { enabled: true, scope: "all", progress: 90 },
  migration: { enabled: true, scope: "all" },
  liquidityDrop: { enabled: true, scope: "all", percent: 20, windowMinutes: 5 },
  walletTrade: { enabled: true, minSol: 0 },
  launchMatch: { enabled: false, keywords: [], watchedCreators: true },
};

export const RELAY_SOURCE: RpcSource = { kind: "rpc", wsUrl: "/rpc", httpUrl: "/rpc", label: "Relay" };
export const REPLAY_SOURCE: ReplaySource = { kind: "replay", url: "replay/mainnet-2026-12-16.ndjson.gz", speed: 1 };

export function defaultSettings(source: SourceConfig = RELAY_SOURCE): Settings {
  return {
    version: 1,
    source,
    unit: "usd",
    view: { tab: "hot", sort: TAB_SORT.hot, filter: { ...DEFAULT_FILTER } },
    tape: { minSol: 0, side: "all", scope: "all" },
    watchlist: { tokens: [], wallets: [] },
    alerts: structuredClone(DEFAULT_ALERTS),
    notifications: { browser: false, sound: false },
    pools: { maxTracked: 40, scout: true },
    images: true,
    ipfsGateway: "https://ipfs.io/ipfs/",
  };
}

type Plain = Record<string, unknown>;
const isPlain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Deep-merges `input` over `fallback`, keeping only keys the fallback knows and values of the
 * same primitive type. Arrays are taken from the input when every item has the fallback's item type.
 */
function merge<T>(fallback: T, input: unknown): T {
  if (isPlain(fallback)) {
    if (!isPlain(input)) return fallback;
    const out: Plain = {};
    for (const [key, value] of Object.entries(fallback)) out[key] = merge(value, input[key]);
    return out as T;
  }
  if (Array.isArray(fallback)) return (Array.isArray(input) ? input : fallback) as T;
  if (typeof fallback === "number") return (typeof input === "number" && Number.isFinite(input) ? input : fallback) as T;
  return (typeof input === typeof fallback ? input : fallback) as T;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function normalizeSource(input: unknown, fallback: SourceConfig): SourceConfig {
  if (!isPlain(input)) return fallback;
  if (input.kind === "replay" && typeof input.url === "string") {
    return { kind: "replay", url: input.url, speed: clamp(Number(input.speed) || 1, 0.25, 16) };
  }
  if (input.kind === "rpc" && typeof input.wsUrl === "string" && typeof input.httpUrl === "string") {
    return { kind: "rpc", wsUrl: input.wsUrl, httpUrl: input.httpUrl, label: typeof input.label === "string" ? input.label : "RPC" };
  }
  return fallback;
}

export function normalizeSettings(input: unknown, fallback: Settings = defaultSettings()): Settings {
  const settings = merge(fallback, input);
  settings.version = 1;
  settings.source = normalizeSource(isPlain(input) ? input.source : undefined, fallback.source);
  if (!Object.hasOwn(TAB_SORT, settings.view.tab)) settings.view.tab = "hot";
  settings.watchlist.tokens = settings.watchlist.tokens.filter((t) => isPlain(t) && typeof t.mint === "string");
  settings.watchlist.wallets = settings.watchlist.wallets.filter((w) => isPlain(w) && typeof w.address === "string");
  settings.alerts.launchMatch.keywords = settings.alerts.launchMatch.keywords.filter((k) => typeof k === "string" && k.trim() !== "");
  settings.pools.maxTracked = clamp(Math.round(settings.pools.maxTracked), 0, 100);
  settings.view.filter.minProgress = clamp(settings.view.filter.minProgress, 0, 100);
  settings.view.filter.maxProgress = clamp(settings.view.filter.maxProgress, 0, 100);
  return settings;
}
