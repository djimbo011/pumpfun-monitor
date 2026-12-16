import type { Engine } from "../core/engine/engine.ts";
import {
  decodeBondingCurve,
  decodeMetaplexMetadata,
  decodePool,
  metaplexMetadataAddress,
  parsedMintMetadata,
  tokenAccountAmount,
} from "../core/protocol/accounts.ts";
import { decodeLogs, isEventLine } from "../core/protocol/events.ts";
import { bondingCurveAddress, canonicalPoolAddress } from "../core/protocol/pda.ts";
import { NATIVE_MINT, PUMP_AMM_PROGRAM, PUMP_PROGRAM } from "../core/protocol/programs.ts";
import type { StreamStatus } from "../core/types.ts";
import type { EngineInput, Stream } from "./inputs.ts";
import { applyInput } from "./inputs.ts";
import { fetchUriMetadata, fetchUsdPrices } from "./offchain.ts";
import { RpcClient } from "./rpc.ts";
import type { LogsValue } from "./socket.ts";
import { SolanaSocket } from "./socket.ts";

export interface LiveConfig {
  wsUrl: string;
  httpUrl: string;
  label: string;
  priceUrl?: string;
}

const PRICE_EVERY_MS = 30_000;
const PRUNE_EVERY_MS = 10_000;
const SCOUT_EVERY_MS = 30 * 60_000;
const SCOUT_LISTEN_MS = 12_000;
const SCOUT_TOP = 20;
const RETRY_AFTER_MS = 5 * 60_000;
const MAX_METADATA_IN_FLIGHT = 3;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * The live data path. One websocket streams the pump program's logs plus the logs of each tracked
 * PumpSwap pool; HTTP RPC fills in what logs cannot give (pool and curve accounts, names of coins
 * launched before the stream started); Jupiter supplies the SOL price.
 */
export class LiveStream implements Stream {
  private readonly socket: SolanaSocket;
  private readonly rpc: RpcClient;
  private readonly poolUnsubscribe = new Map<string, () => void>();
  private readonly attempts = new Map<string, number>();
  private readonly inFlight = new Set<string>();
  private lastPrices = 0;
  private lastPrune = 0;
  private lastScout = 0;
  private scoutStop: (() => void) | null = null;
  private stopPump: (() => void) | null = null;
  private startedAt = 0;
  private readonly engine: Engine;
  private readonly config: LiveConfig;
  private readonly tap: ((input: EngineInput, at: number) => void) | undefined;

  constructor(engine: Engine, config: LiveConfig, tap?: (input: EngineInput, at: number) => void) {
    this.engine = engine;
    this.config = config;
    this.tap = tap;
    this.socket = new SolanaSocket(config.wsUrl);
    this.rpc = new RpcClient(config.httpUrl);
  }

  now(): number {
    return Date.now();
  }

  start(): void {
    this.startedAt = this.now();
    this.socket.start();
    this.stopPump = this.socket.subscribeLogs(PUMP_PROGRAM, (value) => this.onLogs(value));
  }

  stop(): void {
    this.stopPump?.();
    this.scoutStop?.();
    this.socket.stop();
    this.poolUnsubscribe.clear();
    this.engine.trackedPools = new Set();
  }

  private feed(input: EngineInput): void {
    const at = this.now();
    applyInput(this.engine, input, at);
    this.tap?.(input, at);
  }

  private onLogs(value: LogsValue): void {
    if (value.err !== null && value.err !== undefined) return;
    // Keep only lines that decode to an event the engine uses; the rest is noise for the engine
    // and dead weight in recordings.
    const logs = value.logs.filter((line) => isEventLine(line) && decodeLogs([line]).length > 0);
    if (logs.length === 0) return;
    this.feed({ kind: "tx", tx: { signature: value.signature, slot: value.slot, logs } });
  }

  status(): StreamStatus {
    const s = this.socket.status();
    const everConnected = s.reconnects > 0 || s.state === "open" || s.lastMessageAt !== null;
    return {
      kind: "rpc",
      label: this.config.label,
      endpoint: hostOf(this.config.wsUrl),
      state: s.state === "open" ? "live" : everConnected ? "reconnecting" : "connecting",
      since: this.startedAt,
      reconnects: s.reconnects,
      gaps: s.gaps,
      missedSlots: s.missedSlots,
      lastEventAt: s.lastMessageAt,
      lastSlot: s.lastSlot,
      subscriptions: s.subscriptions,
      error: s.state === "open" ? null : s.error,
      replay: null,
    };
  }

  tick(visible: ReadonlySet<string>): void {
    const now = this.now();
    this.reconcilePools();
    if (now - this.lastPrices > PRICE_EVERY_MS) {
      this.lastPrices = now;
      void this.refreshPrices();
    }
    if (now - this.lastPrune > PRUNE_EVERY_MS) {
      this.lastPrune = now;
      this.engine.prune(now, visible);
    }
    const settings = this.engine.settings;
    if (
      settings.pools.scout &&
      settings.pools.maxTracked > 0 &&
      !this.scoutStop &&
      this.socket.status().state === "open" &&
      now - this.lastScout > SCOUT_EVERY_MS
    ) {
      this.scout();
    }
    this.resolveWatchlist();
    this.loadMetadata(visible);
  }

  /** Streams the pools the engine wants and drops the rest. */
  private reconcilePools(): void {
    const desired = new Set(this.engine.desiredPools());
    for (const [address, unsubscribe] of this.poolUnsubscribe) {
      if (!desired.has(address)) {
        unsubscribe();
        this.poolUnsubscribe.delete(address);
      }
    }
    for (const address of desired) {
      if (!this.poolUnsubscribe.has(address)) {
        this.poolUnsubscribe.set(
          address,
          this.socket.subscribeLogs(address, (value) => this.onLogs(value)),
        );
      }
    }
    this.engine.trackedPools = new Set(this.poolUnsubscribe.keys());
  }

  private async refreshPrices(): Promise<void> {
    try {
      const mints = [NATIVE_MINT, ...this.engine.quotes.pricedMints];
      const prices = await fetchUsdPrices(mints, this.config.priceUrl);
      for (const [mint, price] of prices) this.feed({ kind: "price", mint, usd: price.usd, decimals: price.decimals });
    } catch {
      // Keep the last prices; USD columns show a dash while the SOL price is unknown.
    }
  }

  /**
   * Finds busy PumpSwap pools: listens to the whole AMM program for a few seconds, counts trades
   * per pool, then reads the busiest pools' accounts and starts tracking the pump ones.
   */
  private scout(): void {
    this.lastScout = this.now();
    this.engine.unknownPools.clear();
    this.scoutStop = this.socket.subscribeLogs(PUMP_AMM_PROGRAM, (value) => this.onLogs(value));
    setTimeout(() => {
      this.scoutStop?.();
      this.scoutStop = null;
      const top = [...this.engine.unknownPools.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, SCOUT_TOP)
        .map(([address]) => address);
      this.engine.unknownPools.clear();
      void this.resolvePools(top);
    }, SCOUT_LISTEN_MS);
  }

  /** Reads pool accounts and vault balances; only canonical pump pools are kept. */
  private async resolvePools(addresses: readonly string[], expectedMint?: string): Promise<void> {
    if (addresses.length === 0) return;
    try {
      const accounts = await this.rpc.getAccounts(addresses);
      const pools = accounts
        .map((data, i) => ({ address: addresses[i]!, pool: data ? decodePool(data) : null }))
        .filter((p): p is { address: string; pool: NonNullable<typeof p.pool> } => p.pool !== null)
        .filter(
          ({ address, pool }) =>
            (expectedMint === undefined || pool.baseMint === expectedMint) && canonicalPoolAddress(pool.baseMint, pool.quoteMint) === address,
        );
      if (pools.length === 0) return;
      const vaults = await this.rpc.getAccounts(pools.flatMap(({ pool }) => [pool.baseVault, pool.quoteVault]));
      pools.forEach(({ address, pool }, i) => {
        const base = vaults[2 * i] ? tokenAccountAmount(vaults[2 * i]!) : null;
        const quote = vaults[2 * i + 1] ? tokenAccountAmount(vaults[2 * i + 1]!) : null;
        if (base === null || quote === null) return;
        this.feed({
          kind: "pool",
          address,
          mint: pool.baseMint,
          quoteMint: pool.quoteMint,
          vaultBase: base,
          vaultQuote: quote,
          virtualQuote: pool.virtualQuote,
        });
      });
    } catch {
      // The next scout or watchlist pass tries again.
    }
  }

  private due(key: string): boolean {
    const last = this.attempts.get(key);
    return last === undefined || this.now() - last > RETRY_AFTER_MS;
  }

  /** Reads the curve (and pool, once migrated) of watched coins the stream has not shown yet. */
  private resolveWatchlist(): void {
    for (const { mint } of this.engine.settings.watchlist.tokens) {
      const token = this.engine.tokens.get(mint);
      if (token && (token.curve || token.pool)) continue;
      const key = `watch:${mint}`;
      if (!this.due(key) || this.inFlight.has(key)) continue;
      this.attempts.set(key, this.now());
      this.inFlight.add(key);
      void this.resolveCoin(mint).finally(() => this.inFlight.delete(key));
    }
  }

  private async resolveCoin(mint: string): Promise<void> {
    try {
      const [data] = await this.rpc.getAccounts([bondingCurveAddress(mint)]);
      const curve = data ? decodeBondingCurve(data) : null;
      if (curve) this.feed({ kind: "curve", mint, state: curve });
      if (!curve || curve.complete) await this.resolvePools([canonicalPoolAddress(mint, curve?.quoteMint)], mint);
    } catch {
      // Retried after RETRY_AFTER_MS.
    }
  }

  /** Names for coins first seen through a trade, then images and links from the metadata URI. */
  private loadMetadata(visible: ReadonlySet<string>): void {
    for (const mint of visible) {
      if (this.inFlight.size >= MAX_METADATA_IN_FLIGHT) return;
      const token = this.engine.tokens.get(mint);
      if (!token || this.inFlight.has(mint)) continue;
      if (token.metadata === "missing" && this.due(`meta:${mint}`)) {
        this.attempts.set(`meta:${mint}`, this.now());
        this.inFlight.add(mint);
        void this.lookupName(mint).finally(() => this.inFlight.delete(mint));
      } else if (token.metadata === "basic" && token.uri && this.engine.settings.images && this.due(`uri:${mint}`)) {
        this.attempts.set(`uri:${mint}`, this.now());
        this.inFlight.add(mint);
        const uri = token.uri;
        void fetchUriMetadata(uri, this.engine.settings.ipfsGateway)
          .then((data) => this.feed({ kind: "uri", mint, data }))
          .finally(() => this.inFlight.delete(mint));
      }
    }
  }

  private async lookupName(mint: string): Promise<void> {
    try {
      const parsed = await this.rpc.getParsedAccount(mint);
      let meta = parsed ? parsedMintMetadata(parsed.data) : null;
      if (!meta) {
        const [data] = await this.rpc.getAccounts([metaplexMetadataAddress(mint)]);
        meta = data ? decodeMetaplexMetadata(data) : null;
      }
      if (meta) this.feed({ kind: "meta", mint, ...meta });
    } catch {
      // Shown by address until the next attempt.
    }
  }
}
