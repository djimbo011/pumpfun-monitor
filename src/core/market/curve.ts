import { COIN_DECIMALS } from "../protocol/programs.ts";

/** Reserves of a bonding curve, in base units (coin: 6 decimals, quote: its own decimals). */
export interface CurveReserves {
  virtualToken: number;
  virtualQuote: number;
  realToken: number;
  realQuote: number;
}

const COIN_UNIT = 10 ** COIN_DECIMALS;

/** Spot price in quote units per whole coin. */
export function curvePrice(reserves: CurveReserves, quoteDecimals: number): number {
  if (reserves.virtualToken <= 0) return 0;
  return reserves.virtualQuote / 10 ** quoteDecimals / (reserves.virtualToken / COIN_UNIT);
}

/**
 * Share of the curve's sellable coins already bought, from 0 to 1. This is the number pump.fun
 * shows as "bonding curve progress"; the curve completes when real token reserves reach zero.
 */
export function curveProgress(realToken: number, initialRealToken: number): number {
  if (initialRealToken <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - realToken / initialRealToken));
}

/**
 * Quote needed to buy every coin left on the curve (constant product on the virtual reserves,
 * before fees). Returns base units of the quote asset.
 */
export function quoteToComplete(reserves: CurveReserves): number {
  const left = reserves.realToken;
  if (left <= 0) return 0;
  const after = reserves.virtualToken - left;
  if (after <= 0) return Number.POSITIVE_INFINITY;
  return (reserves.virtualQuote * left) / after;
}

/** Market cap in quote units: spot price times total supply. */
export function marketCap(price: number, supplyBaseUnits: number): number {
  return price * (supplyBaseUnits / COIN_UNIT);
}
