/** Outbound links. Every one opens in a new tab with no referrer. */
export const links = {
  pumpCoin: (mint: string) => `https://pump.fun/coin/${mint}`,
  dexscreener: (mint: string) => `https://dexscreener.com/solana/${mint}`,
  token: (mint: string) => `https://solscan.io/token/${mint}`,
  account: (address: string) => `https://solscan.io/account/${address}`,
  tx: (signature: string) => `https://solscan.io/tx/${signature}`,
};

export const EXTERNAL = { target: "_blank", rel: "noopener noreferrer nofollow" } as const;
