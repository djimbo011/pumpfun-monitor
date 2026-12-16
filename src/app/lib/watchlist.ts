import { isAddress } from "../../core/protocol/base58.ts";
import type { Watchlist } from "../../core/settings.ts";

const FORMAT = "curvewatch-watchlist";

export function exportWatchlist(watchlist: Watchlist): Blob {
  const body = { format: FORMAT, version: 1, exportedAt: new Date().toISOString(), ...watchlist };
  return new Blob([JSON.stringify(body, null, 2)], { type: "application/json" });
}

export interface ImportResult {
  watchlist: Watchlist;
  added: number;
  skipped: number;
}

const label = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 40) : undefined);

/**
 * Merges an exported watchlist into the current one. Entries with invalid addresses are skipped;
 * entries already present keep their current label.
 */
export function importWatchlist(current: Watchlist, text: string, now = Date.now()): ImportResult {
  const data = JSON.parse(text) as Record<string, unknown>;
  if (data.format !== FORMAT) throw new Error("This file is not a Curvewatch watchlist export");
  const tokens = [...current.tokens];
  const wallets = [...current.wallets];
  const knownTokens = new Set(tokens.map((t) => t.mint));
  const knownWallets = new Set(wallets.map((w) => w.address));
  let added = 0;
  let skipped = 0;
  for (const entry of Array.isArray(data.tokens) ? data.tokens : []) {
    const mint = (entry as { mint?: unknown })?.mint;
    if (typeof mint !== "string" || !isAddress(mint)) skipped++;
    else if (!knownTokens.has(mint)) {
      knownTokens.add(mint);
      tokens.push({ mint, label: label((entry as { label?: unknown }).label), addedAt: now });
      added++;
    }
  }
  for (const entry of Array.isArray(data.wallets) ? data.wallets : []) {
    const address = (entry as { address?: unknown })?.address;
    if (typeof address !== "string" || !isAddress(address)) skipped++;
    else if (!knownWallets.has(address)) {
      knownWallets.add(address);
      wallets.push({ address, label: label((entry as { label?: unknown }).label), addedAt: now });
      added++;
    }
  }
  return { watchlist: { tokens, wallets }, added, skipped };
}

export function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
