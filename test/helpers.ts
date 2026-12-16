import { decodeBase58 } from "../src/core/protocol/base58.ts";
import type { EventOf } from "../src/core/protocol/events.ts";
import { COMPLETE, CREATE, MIGRATION, POOL_BUY, POOL_CREATE, POOL_SELL, TRADE } from "../src/core/protocol/events.ts";
import type { TxLogs } from "../src/core/engine/engine.ts";

type AnyLayout = { discriminator: string; required: readonly (readonly [string, unknown])[]; optional: readonly (readonly [string, unknown])[] };

/** Encodes an event with the same layout tables the decoder uses, for building test transactions. */
export function encodeEvent(layout: AnyLayout, values: Record<string, unknown>): string {
  const parts: Uint8Array[] = [Uint8Array.from(Buffer.from(layout.discriminator, "hex"))];
  for (const [name, type] of [...layout.required, ...layout.optional]) {
    const value = values[name];
    const view = (size: number, write: (d: DataView) => void) => {
      const bytes = new Uint8Array(size);
      write(new DataView(bytes.buffer));
      parts.push(bytes);
    };
    if (typeof type === "object") view(4, (d) => d.setUint32(0, 0, true));
    else if (type === "u8") view(1, (d) => d.setUint8(0, Number(value ?? 0)));
    else if (type === "bool") view(1, (d) => d.setUint8(0, value ? 1 : 0));
    else if (type === "u16") view(2, (d) => d.setUint16(0, Number(value ?? 0), true));
    else if (type === "u32") view(4, (d) => d.setUint32(0, Number(value ?? 0), true));
    else if (type === "u64") view(8, (d) => d.setBigUint64(0, BigInt(Math.round(Number(value ?? 0))), true));
    else if (type === "i64") view(8, (d) => d.setBigInt64(0, BigInt(Math.round(Number(value ?? 0))), true));
    else if (type === "i128") {
      const big = BigInt(Math.round(Number(value ?? 0)));
      view(16, (d) => {
        d.setBigUint64(0, BigInt.asUintN(64, big), true);
        d.setBigInt64(8, big >> 64n, true);
      });
    } else if (type === "pubkey") parts.push(decodeBase58(String(value ?? "11111111111111111111111111111111")));
    else if (type === "string") {
      const text = new TextEncoder().encode(String(value ?? ""));
      view(4, (d) => d.setUint32(0, text.length, true));
      parts.push(text);
    }
  }
  return `Program data: ${Buffer.concat(parts).toString("base64")}`;
}

let counter = 0;
export function tx(...lines: string[]): TxLogs {
  return { signature: `sig${++counter}`, slot: 1_000 + counter, logs: lines };
}

// Deterministic, valid addresses for tests.
export const MINT = "3zR3LEHuWJiGvxHRmqKN838gDks9x7AdYNQeYAzqpump";
export const CREATOR = "9C4nRvhhVquCKATjDCx5FKvNS9PNgNqgyWy9AcoDjYv5";
export const TRADER = "3pbWBBhA7PJnTHN734mcujdND26m3BmHHCTMN3rk9Qnf";
export const POOL = "GEeCXMwgKPwWBroBr5hoxrwctYfYdW9cQQUQaquwCkfM";
export const WSOL = "So11111111111111111111111111111111111111112";

const V_TOKEN0 = 1_073_000_000_000_000;
const V_SOL0 = 30_000_000_000;
const R_TOKEN0 = 793_100_000_000_000;

export function createLine(at: number, overrides: Partial<EventOf<typeof CREATE>> = {}): string {
  return encodeEvent(CREATE, {
    name: "Test Coin",
    symbol: "TEST",
    uri: "https://ipfs.io/ipfs/QmNrd2tdjLpFxTzHg4vyd2KsqKtdXqon2Knx221P4Vsou7",
    mint: MINT,
    bondingCurve: "HGa8Mzt12YLYjTanyMJ84y8pPDzjPP6ayBw1qGUWtfMJ",
    user: CREATOR,
    creator: CREATOR,
    timestamp: at / 1000,
    virtualTokenReserves: V_TOKEN0,
    virtualSolReserves: V_SOL0,
    realTokenReserves: R_TOKEN0,
    tokenTotalSupply: 1_000_000_000_000_000,
    virtualQuoteReserves: V_SOL0,
    ...overrides,
  });
}

/** A curve state with `soldTokens` base units bought out, as constant product on the virtual reserves. */
export function curveAfter(soldTokens: number) {
  const k = V_TOKEN0 * V_SOL0;
  const virtualTokenReserves = V_TOKEN0 - soldTokens;
  const virtualSolReserves = Math.round(k / virtualTokenReserves);
  return { virtualTokenReserves, virtualSolReserves, realTokenReserves: R_TOKEN0 - soldTokens, realSolReserves: virtualSolReserves - V_SOL0 };
}

export function tradeLine(at: number, opts: { buy: boolean; sol: number; tokens: number; sold: number; user?: string }): string {
  const curve = curveAfter(opts.sold);
  return encodeEvent(TRADE, {
    mint: MINT,
    solAmount: opts.sol * 1e9,
    tokenAmount: opts.tokens,
    isBuy: opts.buy,
    user: opts.user ?? TRADER,
    timestamp: at / 1000,
    ...curve,
    creator: CREATOR,
    ixName: opts.buy ? "buy" : "sell",
    quoteAmount: opts.sol * 1e9,
    virtualQuoteReserves: curve.virtualSolReserves,
    realQuoteReserves: curve.realSolReserves,
  });
}

export function completeLine(at: number): string {
  return encodeEvent(COMPLETE, { user: TRADER, mint: MINT, bondingCurve: "HGa8Mzt12YLYjTanyMJ84y8pPDzjPP6ayBw1qGUWtfMJ", timestamp: at / 1000 });
}

export function migrationLine(at: number): string {
  return encodeEvent(MIGRATION, {
    user: CREATOR,
    mint: MINT,
    mintAmount: 206_900_000_000_000,
    solAmount: 85_015_000_001,
    poolMigrationFee: 15_000_001,
    bondingCurve: "HGa8Mzt12YLYjTanyMJ84y8pPDzjPP6ayBw1qGUWtfMJ",
    timestamp: at / 1000,
    pool: POOL,
  });
}

export function poolCreateLine(at: number): string {
  return encodeEvent(POOL_CREATE, {
    timestamp: at / 1000,
    index: 0,
    creator: CREATOR,
    baseMint: MINT,
    quoteMint: WSOL,
    baseMintDecimals: 6,
    quoteMintDecimals: 9,
    poolBaseAmount: 206_900_000_000_000,
    poolQuoteAmount: 85_000_000_000,
    pool: POOL,
  });
}

export function poolTradeLine(
  at: number,
  opts: { buy: boolean; base: number; quote: number; poolBase: number; poolQuote: number; virtualQuote?: number; user?: string },
): string {
  const shared = {
    timestamp: at / 1000,
    poolBaseTokenReserves: opts.poolBase,
    poolQuoteTokenReserves: opts.poolQuote,
    lpFee: 0,
    pool: POOL,
    user: opts.user ?? TRADER,
    coinCreator: CREATOR,
    virtualQuoteReserves: opts.virtualQuote ?? 0,
  };
  return opts.buy
    ? encodeEvent(POOL_BUY, { ...shared, baseAmountOut: opts.base, quoteAmountIn: opts.quote })
    : encodeEvent(POOL_SELL, { ...shared, baseAmountIn: opts.base, quoteAmountOut: opts.quote });
}
