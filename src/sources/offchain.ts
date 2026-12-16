/**
 * Off-chain lookups: USD prices from Jupiter's public price API and coin metadata JSON from the
 * coin's URI (usually IPFS). Both were checked for browser access on 15 Dec 2026: Jupiter echoes
 * the page origin in Access-Control-Allow-Origin and ipfs.io sends `*`.
 */

export const JUPITER_PRICE_URL = "https://lite-api.jup.ag/price/v3";

export interface UsdPrice {
  usd: number;
  decimals: number | undefined;
}

export async function fetchUsdPrices(mints: readonly string[], endpoint = JUPITER_PRICE_URL): Promise<Map<string, UsdPrice>> {
  const out = new Map<string, UsdPrice>();
  for (let i = 0; i < mints.length; i += 50) {
    const ids = mints.slice(i, i + 50).join(",");
    const response = await fetch(`${endpoint}?ids=${ids}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`price API: HTTP ${response.status}`);
    const body = (await response.json()) as Record<string, { usdPrice?: number; decimals?: number } | null>;
    for (const [mint, entry] of Object.entries(body)) {
      if (entry && typeof entry.usdPrice === "number" && entry.usdPrice > 0) out.set(mint, { usd: entry.usdPrice, decimals: entry.decimals });
    }
  }
  return out;
}

export interface UriMetadata {
  image: string | null;
  description: string | null;
  links: { website: string | null; twitter: string | null; telegram: string | null };
}

const IPFS_PATH = /\/ipfs\/([A-Za-z0-9]+)(\/[^?#]*)?/;

/** Points IPFS URLs (any gateway, or ipfs://) at the configured gateway; leaves other URLs alone. */
export function viaGateway(url: string, gateway: string): string {
  const base = gateway.endsWith("/") ? gateway : `${gateway}/`;
  if (url.startsWith("ipfs://")) return base + url.slice("ipfs://".length).replace(/^ipfs\//, "");
  const match = IPFS_PATH.exec(url);
  return match ? `${base}${match[1]}${match[2] ?? ""}` : url;
}

function httpUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 300) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function socialUrl(value: unknown, host: string): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const handle = /^@?([A-Za-z0-9_]{1,32})$/.exec(text);
  if (handle) return `https://${host}/${handle[1]}`;
  return httpUrl(text);
}

/** Reads the fields the dashboard shows from a coin's metadata JSON. Never throws. */
export function parseUriMetadata(json: unknown, gateway: string): UriMetadata {
  const data = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  const image = typeof data.image === "string" ? httpUrl(viaGateway(data.image, gateway)) : null;
  const description = typeof data.description === "string" ? data.description.trim().slice(0, 600) || null : null;
  return {
    image,
    description,
    links: {
      website: httpUrl(data.website),
      twitter: socialUrl(data.twitter, "x.com"),
      telegram: socialUrl(data.telegram, "t.me"),
    },
  };
}

/**
 * Downloads and parses a coin's metadata file. Returns null when the URI is not http(s) after the
 * gateway rewrite, the request fails or times out, or the file is over 100 KB or not JSON. The coin
 * then keeps the name and symbol from its create event, with no image or links, and is not retried.
 */
export async function fetchUriMetadata(uri: string, gateway: string): Promise<UriMetadata | null> {
  const url = httpUrl(viaGateway(uri, gateway));
  if (!url) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return null;
    const text = await response.text();
    if (text.length > 100_000) return null;
    return parseUriMetadata(JSON.parse(text), gateway);
  } catch {
    return null;
  }
}
