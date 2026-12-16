import { shortAddress } from "../../core/format.ts";
import styles from "./CoinName.module.css";

/** Symbol first, then the name in the muted ink. Coins seen before their metadata show the mint. */
export function CoinName({ symbol, name, mint }: { symbol: string | null; name: string | null; mint: string }) {
  if (!symbol && !name) return <span className={`${styles.symbol} mono`}>{shortAddress(mint)}</span>;
  return (
    <span className={styles.coin}>
      <span className={styles.symbol}>{symbol || name}</span>
      {name && symbol && name !== symbol && <span className={styles.name}>{name}</span>}
    </span>
  );
}

export const coinLabel = (row: { symbol: string | null; name: string | null; mint: string }) => row.symbol || row.name || shortAddress(row.mint);
