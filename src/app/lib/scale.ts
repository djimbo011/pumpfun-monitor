export interface Linear {
  (value: number): number;
  invert(position: number): number;
}

export function linear([d0, d1]: readonly [number, number], [r0, r1]: readonly [number, number]): Linear {
  const span = d1 - d0 || 1;
  const scale = ((value: number) => r0 + ((value - d0) / span) * (r1 - r0)) as Linear;
  scale.invert = (position: number) => d0 + ((position - r0) / (r1 - r0 || 1)) * span;
  return scale;
}

/** About `count` round tick values covering [min, max] (1, 2 or 5 times a power of ten apart). */
export function niceTicks(min: number, max: number, count: number): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
  const ticks: number[] = [];
  for (let value = Math.ceil(min / step) * step; value <= max + step * 1e-9; value += step) ticks.push(Number(value.toPrecision(12)));
  return ticks;
}

/** Index of the item whose key is closest to `target`; items must be sorted by key. */
export function nearestIndex<T>(items: readonly T[], target: number, key: (item: T) => number): number {
  let low = 0;
  let high = items.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (key(items[mid]!) < target) low = mid;
    else high = mid;
  }
  if (items.length === 0) return -1;
  return Math.abs(key(items[low]!) - target) <= Math.abs(key(items[high]!) - target) ? low : high;
}
