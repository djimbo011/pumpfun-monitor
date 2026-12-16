/** Number and address formatting shared by the engine (alert text) and the UI. */

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const compact2 = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

export function shortAddress(address: string): string {
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

function fixed(value: number, digits: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** SOL amounts without the unit: two decimals below 10, one below 100, none above. */
export function formatSolAmount(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 100_000) return compact.format(value);
  if (abs >= 100) return fixed(value, 0);
  if (abs >= 10) return fixed(value, 1);
  if (abs >= 0.01 || abs === 0) return fixed(value, 2);
  return value.toPrecision(2);
}

export function formatSol(value: number): string {
  return `${formatSolAmount(value)} SOL`;
}

export function formatUsd(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 10_000) return `$${compact2.format(value)}`;
  if (abs >= 100) return `$${fixed(value, 0)}`;
  if (abs >= 1) return `$${fixed(value, 2)}`;
  if (abs === 0) return "$0";
  return `$${value.toPrecision(2)}`;
}

/** Ratio to percent with a sign: 0.123 becomes "+12.3%". */
export function formatChange(ratio: number): string {
  const percent = ratio * 100;
  const digits = Math.abs(percent) >= 100 ? 0 : 1;
  const text = fixed(Math.abs(percent), digits);
  if (text === fixed(0, digits)) return `${text}%`;
  return `${percent > 0 ? "+" : "−"}${text}%`;
}

export function formatPercent(ratio: number, digits = 0): string {
  return `${fixed(ratio * 100, digits)}%`;
}

export function formatCount(value: number): string {
  return value >= 10_000 ? compact.format(value) : value.toLocaleString("en-US");
}

/** Coin amounts, which run into the hundreds of millions. */
export function formatCoins(value: number): string {
  return value >= 1_000 ? compact2.format(value) : fixed(value, value >= 1 ? 0 : 2);
}

/** A count with its noun: "1 trade", "2,140 trades". Only for nouns that take an "s". */
export function plural(count: number, noun: string): string {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** A delay of a few seconds, where tenths matter below ten: "0.8s", "2.4s", "14s". */
export function formatDelay(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d`;
}
