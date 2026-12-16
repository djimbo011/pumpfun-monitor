export const BUCKET_MS = 10_000;
export const HISTORY_MS = 60 * 60_000;

export interface Bucket {
  start: number;
  volumeSol: number;
  buySol: number;
  buys: number;
  sells: number;
  /** Price in SOL per coin at the first and last trade of the bucket (0 when unknown). */
  open: number;
  close: number;
  firstAt: number;
  lastAt: number;
}

export interface WindowSum {
  volumeSol: number;
  buySol: number;
  buys: number;
  sells: number;
}

const EMPTY: WindowSum = { volumeSol: 0, buySol: 0, buys: 0, sells: 0 };

/**
 * Trading activity of one coin in 10-second buckets over the last hour. Buckets exist only for
 * periods with trades, so a quiet coin costs a few objects while a busy one holds at most 360.
 */
export class Activity {
  readonly buckets: Bucket[] = [];

  add(at: number, side: "buy" | "sell", valueSol: number, priceSol: number): void {
    const start = Math.floor(at / BUCKET_MS) * BUCKET_MS;
    let index = this.buckets.length - 1;
    while (index >= 0 && this.buckets[index]!.start > start) index--;
    let bucket = this.buckets[index];
    if (!bucket || bucket.start !== start) {
      bucket = { start, volumeSol: 0, buySol: 0, buys: 0, sells: 0, open: priceSol, close: priceSol, firstAt: at, lastAt: at };
      this.buckets.splice(index + 1, 0, bucket);
    }
    bucket.volumeSol += valueSol;
    if (side === "buy") {
      bucket.buys++;
      bucket.buySol += valueSol;
    } else {
      bucket.sells++;
    }
    // Notifications can arrive slightly out of order, so open and close follow trade time.
    if (priceSol > 0) {
      if (at >= bucket.lastAt || bucket.close <= 0) {
        bucket.close = priceSol;
        bucket.lastAt = at;
      }
      if (at < bucket.firstAt || bucket.open <= 0) {
        bucket.open = priceSol;
        bucket.firstAt = at;
      }
    }
  }

  /** Totals for trades in [from, to). */
  between(from: number, to: number): WindowSum {
    let sum: WindowSum | null = null;
    for (let i = this.buckets.length - 1; i >= 0; i--) {
      const bucket = this.buckets[i]!;
      if (bucket.start >= to) continue;
      if (bucket.start + BUCKET_MS <= from) break;
      sum ??= { ...EMPTY };
      sum.volumeSol += bucket.volumeSol;
      sum.buySol += bucket.buySol;
      sum.buys += bucket.buys;
      sum.sells += bucket.sells;
    }
    return sum ?? EMPTY;
  }

  last(now: number, windowMs: number): WindowSum {
    return this.between(now - windowMs, now + BUCKET_MS);
  }

  /** Price at a past moment: the close of the last bucket that started before it. */
  priceAt(time: number): number | null {
    for (let i = this.buckets.length - 1; i >= 0; i--) {
      const bucket = this.buckets[i]!;
      if (bucket.start < time) return bucket.close > 0 ? bucket.close : null;
    }
    const first = this.buckets[0];
    return first && first.open > 0 ? first.open : null;
  }

  get firstAt(): number | null {
    return this.buckets[0]?.start ?? null;
  }

  prune(now: number): void {
    const cutoff = now - HISTORY_MS;
    let drop = 0;
    while (drop < this.buckets.length && this.buckets[drop]!.start + BUCKET_MS <= cutoff) drop++;
    if (drop > 0) this.buckets.splice(0, drop);
  }
}
