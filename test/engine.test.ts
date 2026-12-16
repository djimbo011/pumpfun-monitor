import { describe, expect, it } from "vitest";
import { Engine } from "../src/core/engine/engine.ts";
import { sortRows, tableRows, tokenDetail } from "../src/core/engine/views.ts";
import { USDC_MINT } from "../src/core/protocol/programs.ts";
import type { Settings } from "../src/core/settings.ts";
import { defaultSettings, normalizeSettings } from "../src/core/settings.ts";
import type { TokenRow } from "../src/core/types.ts";
import { CREATOR, MINT, POOL, TRADER, completeLine, createLine, curveAfter, migrationLine, poolCreateLine, poolTradeLine, tradeLine, tx } from "./helpers.ts";

const T0 = Date.UTC(2026, 11, 15, 14, 0, 0);
const R_TOKEN0 = 793_100_000_000_000;

function makeEngine(mutate?: (settings: Settings) => void): Engine {
  const settings = defaultSettings();
  mutate?.(settings);
  const engine = new Engine(settings);
  engine.quotes.setSolUsd(55);
  return engine;
}

function launch(engine: Engine, at = T0): void {
  engine.ingest(tx(createLine(at)), at);
}

const rules = (engine: Engine) => engine.alerts.log.values.map((a) => a.rule);

describe("bonding curve coins", () => {
  it("prices a fresh launch from its starting reserves", () => {
    const engine = makeEngine();
    launch(engine);
    const token = engine.tokens.get(MINT)!;
    expect(token.name).toBe("Test Coin");
    expect(token.launchedAt).toBe(T0);
    expect(engine.progress(token)).toBe(0);
    // 30 SOL / 1,073,000,000 coins × 1,000,000,000 supply
    expect(engine.mcapSol(token)).toBeCloseTo(27.959, 2);
    expect(engine.launches.values).toEqual([MINT]);
  });

  it("follows progress and price through trades", () => {
    const engine = makeEngine();
    launch(engine);
    const sold = R_TOKEN0 / 2;
    engine.ingest(tx(tradeLine(T0 + 1000, { buy: true, sol: 20, tokens: sold, sold })), T0 + 1000);
    const token = engine.tokens.get(MINT)!;
    const curve = curveAfter(sold);
    expect(engine.progress(token)).toBeCloseTo(0.5, 6);
    expect(engine.priceSol(token)).toBeCloseTo(curve.virtualSolReserves / 1e9 / (curve.virtualTokenReserves / 1e6), 12);
    expect(token.trades).toBe(1);
    expect(token.volumeSol).toBe(20);
  });

  it("counts the creator's own trades as dev trades", () => {
    const engine = makeEngine();
    const at = T0 + 1000;
    engine.ingest(tx(createLine(T0), tradeLine(at, { buy: true, sol: 2, tokens: 60e12, sold: 60e12, user: CREATOR })), at);
    const token = engine.tokens.get(MINT)!;
    expect(token.dev.boughtCoins).toBe(60e6);
    expect(token.recent.values[0]?.isDev).toBe(true);
  });

  it("raises a dev-sell alert once the creator sells past the threshold", () => {
    const engine = makeEngine((s) => (s.alerts.devSell.scope = "all"));
    engine.ingest(tx(createLine(T0), tradeLine(T0, { buy: true, sol: 2, tokens: 60e12, sold: 60e12, user: CREATOR })), T0);
    engine.ingest(tx(tradeLine(T0 + 5000, { buy: false, sol: 0.5, tokens: 20e12, sold: 40e12, user: CREATOR })), T0 + 5000);
    expect(rules(engine)).not.toContain("devSell");
    engine.ingest(tx(tradeLine(T0 + 9000, { buy: false, sol: 0.5, tokens: 20e12, sold: 20e12, user: CREATOR })), T0 + 9000);
    expect(rules(engine).filter((r) => r === "devSell")).toHaveLength(1);
    expect(engine.alerts.log.values[0]?.detail).toContain("67%");
  });

  it("raises near-graduation only when the threshold is crossed", () => {
    const engine = makeEngine();
    launch(engine);
    engine.ingest(tx(tradeLine(T0 + 1000, { buy: true, sol: 30, tokens: R_TOKEN0 * 0.8, sold: R_TOKEN0 * 0.8 })), T0 + 1000);
    expect(rules(engine)).not.toContain("nearGraduation");
    engine.ingest(tx(tradeLine(T0 + 2000, { buy: true, sol: 8, tokens: R_TOKEN0 * 0.12, sold: R_TOKEN0 * 0.92 })), T0 + 2000);
    engine.ingest(tx(tradeLine(T0 + 3000, { buy: true, sol: 1, tokens: R_TOKEN0 * 0.01, sold: R_TOKEN0 * 0.93 })), T0 + 3000);
    expect(rules(engine).filter((r) => r === "nearGraduation")).toHaveLength(1);
  });

  it("applies the large-trade threshold and the per-coin cooldown", () => {
    const engine = makeEngine((s) => (s.alerts.largeTrade.minSol = 10));
    launch(engine);
    engine.ingest(tx(tradeLine(T0 + 1000, { buy: true, sol: 9, tokens: 1e12, sold: 1e12 })), T0 + 1000);
    engine.ingest(tx(tradeLine(T0 + 2000, { buy: true, sol: 12, tokens: 1e12, sold: 2e12 })), T0 + 2000);
    engine.ingest(tx(tradeLine(T0 + 3000, { buy: true, sol: 12, tokens: 1e12, sold: 3e12 })), T0 + 3000);
    // Separate trades are separate events, so the cooldown key is the trade, not the coin.
    expect(rules(engine).filter((r) => r === "largeTrade")).toHaveLength(2);
  });

  it("detects a trade burst within the window", () => {
    const engine = makeEngine((s) => {
      s.alerts.tradeBurst.minTrades = 20;
      s.alerts.tradeBurst.windowSeconds = 30;
    });
    launch(engine);
    for (let i = 1; i <= 25; i++) {
      engine.ingest(tx(tradeLine(T0 + i * 1000, { buy: i % 3 !== 0, sol: 0.2, tokens: 1e11, sold: i * 1e11 })), T0 + i * 1000);
    }
    expect(rules(engine).filter((r) => r === "tradeBurst")).toHaveLength(1);
  });

  it("needs a baseline before calling volume unusual", () => {
    const engine = makeEngine((s) => Object.assign(s.alerts.volumeSpike, { windowSeconds: 60, minSol: 20, multiple: 4, baselineMinutes: 10 }));
    launch(engine);
    // A loud first minute has nothing to compare with.
    for (let i = 1; i <= 10; i++) engine.ingest(tx(tradeLine(T0 + i * 3000, { buy: true, sol: 3, tokens: 1e11, sold: i * 1e11 })), T0 + i * 3000);
    expect(rules(engine)).not.toContain("volumeSpike");
    // Ten quiet minutes, then a burst.
    let sold = 1e12;
    for (let m = 1; m <= 10; m++) {
      const at = T0 + 60_000 + m * 60_000;
      sold += 1e10;
      engine.ingest(tx(tradeLine(at, { buy: true, sol: 0.5, tokens: 1e10, sold })), at);
    }
    const burstAt = T0 + 12 * 60_000;
    for (let i = 0; i < 6; i++) {
      sold += 1e11;
      engine.ingest(tx(tradeLine(burstAt + i * 5000, { buy: true, sol: 5, tokens: 1e11, sold })), burstAt + i * 5000);
    }
    expect(rules(engine)).toContain("volumeSpike");
  });

  it("values trades of a USDC-paired coin through the SOL price", () => {
    const engine = makeEngine();
    engine.ingest(tx(createLine(T0, { quoteMint: USDC_MINT, virtualQuoteReserves: 4_000_000_000 })), T0);
    const token = engine.tokens.get(MINT)!;
    expect(token.quoteMint).toBe(USDC_MINT);
    // 4,000 USDC of virtual reserves at $55 per SOL
    expect(engine.mcapSol(token)).toBeCloseTo(((4000 / 1_073_000_000) * 1e9) / 55, 4);
  });

  it("reports the median delay between a trade's block time and its arrival", () => {
    const engine = makeEngine();
    launch(engine);
    expect(engine.meter.read(T0).delayMs).toBeNull();
    // One slow delivery does not move the median.
    const delays = [800, 1_200, 1_500, 2_000, 4_000];
    let end = T0;
    delays.forEach((delay, i) => {
      const blockTime = T0 + (i + 1) * 1000;
      end = blockTime + delay;
      engine.ingest(tx(tradeLine(blockTime, { buy: true, sol: 0.1, tokens: 1e12, sold: (i + 1) * 1e12 })), end);
    });
    expect(engine.meter.read(end).delayMs).toBe(1_500);
    // Ten seconds without trades leave no samples in the window.
    expect(engine.meter.read(end + 11_000).delayMs).toBeNull();
  });

  it("ignores failed and duplicate transactions", () => {
    const engine = makeEngine();
    launch(engine);
    const trade = tx(tradeLine(T0 + 1000, { buy: true, sol: 1, tokens: 1e12, sold: 1e12 }));
    engine.ingest({ ...trade, err: { InstructionError: [0, { Custom: 6001 }] } }, T0 + 1000);
    expect(engine.tokens.get(MINT)!.trades).toBe(0);
    engine.ingest(trade, T0 + 1000);
    engine.ingest(trade, T0 + 1000);
    expect(engine.tokens.get(MINT)!.trades).toBe(1);
  });
});

describe("migration and PumpSwap pools", () => {
  function migrated(engine: Engine): void {
    launch(engine);
    engine.ingest(tx(tradeLine(T0 + 1000, { buy: true, sol: 85, tokens: R_TOKEN0, sold: R_TOKEN0 }), completeLine(T0 + 1000)), T0 + 1000);
    engine.ingest(tx(poolCreateLine(T0 + 4000), migrationLine(T0 + 4000)), T0 + 4000);
  }

  it("moves the coin to its pool with the pool's opening reserves", () => {
    const engine = makeEngine();
    migrated(engine);
    const token = engine.tokens.get(MINT)!;
    const pool = engine.pools.get(POOL)!;
    expect(token.phase).toBe("migrated");
    expect(token.pool).toBe(POOL);
    expect(pool.base).toBe(206_900_000_000_000);
    expect(engine.liquiditySol(pool)).toBeCloseTo(170, 6);
    expect(engine.happenings.values.map((h) => h.kind)).toEqual(["migration", "complete"]);
    expect(engine.alerts.log.values[0]?.detail).toBe("PumpSwap pool opened with 170 SOL of liquidity");
    expect(engine.desiredPools()).toEqual([POOL]);
  });

  it("falls back to the migration amounts when the pool event is missing", () => {
    const engine = makeEngine();
    launch(engine);
    engine.ingest(tx(migrationLine(T0 + 4000)), T0 + 4000);
    expect(engine.pools.get(POOL)!.quote).toBe(85_000_000_000);
  });

  it("updates reserves and price from pool trades, using effective quote reserves", () => {
    const engine = makeEngine();
    migrated(engine);
    engine.ingest(
      tx(poolTradeLine(T0 + 10_000, { buy: true, base: 1e12, quote: 0.5e9, poolBase: 206.9e12, poolQuote: 85.2e9, virtualQuote: -0.2e9 })),
      T0 + 10_000,
    );
    const pool = engine.pools.get(POOL)!;
    expect(pool.base).toBe(205.9e12);
    expect(pool.quote).toBe(85.5e9);
    expect(engine.priceSol(engine.tokens.get(MINT)!)).toBeCloseTo(85.5 / 205.9e6, 14);
  });

  it("ignores a late curve trade once the coin trades in its pool", () => {
    const engine = makeEngine();
    migrated(engine);
    const before = engine.priceSol(engine.tokens.get(MINT)!);
    engine.ingest(tx(tradeLine(T0 + 900, { buy: true, sol: 1, tokens: 1e12, sold: 1e12 })), T0 + 20_000);
    expect(engine.priceSol(engine.tokens.get(MINT)!)).toBe(before);
  });

  it("alerts when pool liquidity falls past the threshold", () => {
    const engine = makeEngine();
    migrated(engine);
    let quote = 85e9;
    let base = 206.9e12;
    for (let i = 1; i <= 6; i++) {
      const sellQuote = 4e9;
      engine.ingest(
        tx(poolTradeLine(T0 + 4000 + i * 20_000, { buy: false, base: 10e12, quote: sellQuote, poolBase: base, poolQuote: quote })),
        T0 + 4000 + i * 20_000,
      );
      base += 10e12;
      quote -= sellQuote;
    }
    expect(rules(engine)).toContain("liquidityDrop");
  });
});

describe("watchlists and launch matching", () => {
  it("alerts on trades by a watched wallet and keeps them in the watched tape", () => {
    const engine = makeEngine((s) => s.watchlist.wallets.push({ address: TRADER, label: "desk", addedAt: T0 }));
    launch(engine);
    engine.ingest(tx(tradeLine(T0 + 1000, { buy: true, sol: 0.3, tokens: 1e12, sold: 1e12 })), T0 + 1000);
    expect(engine.alerts.log.values[0]).toMatchObject({ rule: "walletTrade", detail: "desk bought 0.30 SOL" });
    expect(engine.tapeWatched.values).toHaveLength(1);
    expect(engine.tapeWatched.values[0]?.traderLabel).toBe("desk");
  });

  it("matches new launches by keyword", () => {
    const engine = makeEngine((s) => Object.assign(s.alerts.launchMatch, { enabled: true, keywords: ["coin"] }));
    launch(engine);
    expect(engine.alerts.log.values[0]).toMatchObject({ rule: "launchMatch", detail: 'Name matches "coin"' });
  });
});

describe("table views", () => {
  const row = (mint: string, patch: Partial<TokenRow>): TokenRow => ({
    mint,
    name: null,
    symbol: null,
    image: null,
    launchedAt: null,
    firstSeenAt: 0,
    phase: "curve",
    progress: 0,
    priceSol: null,
    mcapSol: null,
    mcapUsd: null,
    change5m: null,
    volume5mSol: 0,
    volume1hSol: 0,
    trades5m: 0,
    buys5m: 0,
    sells5m: 0,
    liquiditySol: null,
    liquidityChange5m: null,
    lastTradeAt: null,
    quoteSymbol: "SOL",
    mayhem: false,
    watched: false,
    devSold: null,
    ...patch,
  });

  it("sorts unknown values last in both directions", () => {
    const rows = [row("a", { mcapSol: 10 }), row("b", { mcapSol: null }), row("c", { mcapSol: 30 })];
    expect(sortRows([...rows], "mcap", "desc").map((r) => r.mint)).toEqual(["c", "a", "b"]);
    expect(sortRows([...rows], "mcap", "asc").map((r) => r.mint)).toEqual(["a", "c", "b"]);
  });

  it("puts the youngest launch first for age ascending", () => {
    const rows = [row("old", { launchedAt: 1 }), row("young", { launchedAt: 5 })];
    expect(sortRows(rows, "age", "asc").map((r) => r.mint)).toEqual(["young", "old"]);
  });

  it("filters the table by tab, search and market cap", () => {
    const engine = makeEngine();
    launch(engine);
    const view = engine.settings.view;
    expect(tableRows(engine, { ...view, tab: "new" }, T0).total).toBe(1);
    expect(tableRows(engine, { ...view, tab: "migrated" }, T0).total).toBe(0);
    expect(tableRows(engine, { ...view, tab: "new", filter: { ...view.filter, search: "tes" } }, T0).total).toBe(1);
    expect(tableRows(engine, { ...view, tab: "new", filter: { ...view.filter, search: "nope" } }, T0).total).toBe(0);
    // Launch market cap is about 28 SOL, $1,538 at $55.
    expect(tableRows(engine, { ...view, tab: "new", filter: { ...view.filter, minMcapUsd: 1_500 } }, T0).total).toBe(1);
    expect(tableRows(engine, { ...view, tab: "new", filter: { ...view.filter, minMcapUsd: 2_000 } }, T0).total).toBe(0);
  });

  it("builds a coin detail with curve numbers and the price series", () => {
    const engine = makeEngine();
    launch(engine);
    engine.ingest(tx(tradeLine(T0 + 15_000, { buy: true, sol: 5, tokens: 100e12, sold: 100e12 })), T0 + 15_000);
    const detail = tokenDetail(engine, MINT, T0 + 16_000)!;
    expect(detail.curve?.realToken).toBe(693.1e6);
    expect(detail.curve?.toCompleteSol).toBeGreaterThan(40);
    expect(detail.series).toHaveLength(1);
    expect(detail.trades).toHaveLength(1);
  });

  it("keeps watched coins when pruning idle ones", () => {
    const engine = makeEngine((s) => s.watchlist.tokens.push({ mint: MINT, addedAt: T0 }));
    launch(engine);
    engine.launches.clear();
    engine.prune(T0 + 3 * 60 * 60_000);
    expect(engine.tokens.has(MINT)).toBe(true);
    engine.configure(defaultSettings());
    engine.prune(T0 + 3 * 60 * 60_000);
    expect(engine.tokens.has(MINT)).toBe(false);
  });
});

describe("settings", () => {
  it("falls back to defaults for missing or malformed values", () => {
    const settings = normalizeSettings({ unit: 5, view: { tab: "bogus", filter: { minProgress: 300 } }, alerts: { largeTrade: { minSol: "x" } } });
    expect(settings.unit).toBe("usd");
    expect(settings.view.tab).toBe("hot");
    expect(settings.view.filter.minProgress).toBe(100);
    expect(settings.alerts.largeTrade.minSol).toBe(defaultSettings().alerts.largeTrade.minSol);
  });

  it("keeps valid values and drops malformed watchlist entries", () => {
    const settings = normalizeSettings({ unit: "sol", watchlist: { tokens: [{ mint: MINT, addedAt: 1 }, { nope: true }], wallets: "x" } });
    expect(settings.unit).toBe("sol");
    expect(settings.watchlist.tokens).toHaveLength(1);
    expect(settings.watchlist.wallets).toEqual([]);
  });

  it("accepts a replay or RPC source and rejects anything else", () => {
    expect(normalizeSettings({ source: { kind: "replay", url: "x.gz", speed: 100 } }).source).toEqual({ kind: "replay", url: "x.gz", speed: 16 });
    expect(normalizeSettings({ source: { kind: "ftp" } }).source).toEqual(defaultSettings().source);
  });
});
