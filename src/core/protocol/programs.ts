/** Program ids and well-known mints, as published in pump-fun/pump-public-docs. */
export const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const PUMP_AMM_PROGRAM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";

/** `Pubkey::default()`: pump events use it as the quote mint of SOL-paired coins. */
export const DEFAULT_PUBKEY = "11111111111111111111111111111111";
export const NATIVE_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** Every pump coin is minted with 6 decimals. */
export const COIN_DECIMALS = 6;
export const SOL_DECIMALS = 9;

/** Fallbacks for coins first seen through a trade, matching the current `Global` account. */
export const DEFAULT_TOKEN_SUPPLY = 1_000_000_000_000_000;
export const DEFAULT_INITIAL_REAL_TOKEN_RESERVES = 793_100_000_000_000;
