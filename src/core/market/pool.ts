import { COIN_DECIMALS } from "../protocol/programs.ts";

/**
 * PumpSwap prices trades on effective quote reserves: the quote vault balance plus the pool's
 * signed `virtual_quote_reserves` (fees waiting in the vault are subtracted, see
 * NEGATIVE_VIRTUAL_QUOTE_RESERVES.md in pump-public-docs). Base reserves are the vault balance.
 */
export interface PoolReserves {
  base: number;
  quote: number;
}

export function effectiveQuote(vaultQuote: number, virtualQuote: number | undefined): number {
  return Math.max(0, vaultQuote + (virtualQuote ?? 0));
}

export function poolPrice(reserves: PoolReserves, quoteDecimals: number): number {
  if (reserves.base <= 0) return 0;
  return reserves.quote / 10 ** quoteDecimals / (reserves.base / 10 ** COIN_DECIMALS);
}

/**
 * Pool value counted the way DEX screens do: both sides at the pool's own price, which for a
 * constant-product pool is twice the quote side. Returned in whole quote units.
 */
export function poolLiquidity(reserves: PoolReserves, quoteDecimals: number): number {
  return (2 * reserves.quote) / 10 ** quoteDecimals;
}

/**
 * Reserves right after a trade. Events report the reserves a trade was priced on; the base side
 * moves by exactly the traded amount (verified on mainnet events), and the effective quote side
 * moves by the quote that stays in the pool as liquidity: the swap amount plus the LP fee.
 */
export function reservesAfterTrade(before: PoolReserves, side: "buy" | "sell", baseAmount: number, quoteToPool: number): PoolReserves {
  return side === "buy"
    ? { base: before.base - baseAmount, quote: before.quote + quoteToPool }
    : { base: before.base + baseAmount, quote: Math.max(0, before.quote - quoteToPool) };
}
