import { NATIVE_MINT, SOL_DECIMALS, USDC_MINT } from "../protocol/programs.ts";

const KNOWN: Record<string, { symbol: string; decimals: number }> = {
  [NATIVE_MINT]: { symbol: "SOL", decimals: SOL_DECIMALS },
  [USDC_MINT]: { symbol: "USDC", decimals: 6 },
  pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn: { symbol: "PUMP", decimals: 6 },
};

/**
 * Prices of the assets coins are paired with. Most coins trade against SOL; some use USDC, the
 * PUMP token or another pump coin. Every amount is converted to SOL so volumes can be summed;
 * USD figures are SOL figures times the SOL price.
 */
export class QuoteBook {
  solUsd: number | null = null;
  private readonly usd = new Map<string, number>([[USDC_MINT, 1]]);
  private readonly decimals = new Map<string, number>();
  private readonly seen = new Set<string>();

  setSolUsd(price: number | null): void {
    this.solUsd = price !== null && price > 0 ? price : null;
  }

  setUsdPrice(mint: string, price: number, decimals?: number): void {
    if (mint === NATIVE_MINT) return this.setSolUsd(price);
    if (price > 0) this.usd.set(mint, price);
    if (decimals !== undefined) this.decimals.set(mint, decimals);
  }

  decimalsOf(mint: string): number {
    return KNOWN[mint]?.decimals ?? this.decimals.get(mint) ?? 6;
  }

  symbolOf(mint: string): string {
    return KNOWN[mint]?.symbol ?? `${mint.slice(0, 4)}…`;
  }

  /** Remembers a quote mint so the price feed can fetch it. */
  note(mint: string): void {
    if (mint !== NATIVE_MINT && mint !== USDC_MINT) this.seen.add(mint);
  }

  /** Quote mints other than SOL and USDC that showed up in trades. */
  get pricedMints(): string[] {
    return [...this.seen];
  }

  /** Value of whole quote units in SOL, from the USD feed. Null when unknown. */
  usdQuoteToSol(mint: string, amount: number): number | null {
    if (mint === NATIVE_MINT) return amount;
    const usd = this.usd.get(mint);
    return usd !== undefined && this.solUsd !== null ? (amount * usd) / this.solUsd : null;
  }

  toUsd(sol: number | null): number | null {
    return sol !== null && this.solUsd !== null ? sol * this.solUsd : null;
  }
}
