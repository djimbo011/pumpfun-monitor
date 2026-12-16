import { decodeBase58 } from "./base58.ts";
import { findProgramAddress } from "./pda.ts";
import { ByteReader } from "./reader.ts";

/** Account layouts read over HTTP RPC, from the same IDLs as the events (8-byte discriminator first). */

function hasDiscriminator(bytes: Uint8Array, hex: string): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)) return false;
  }
  return true;
}

export interface BondingCurveAccount {
  virtualToken: number;
  virtualQuote: number;
  realToken: number;
  realQuote: number;
  supply: number;
  complete: boolean;
  creator: string;
  mayhem: boolean;
  quoteMint: string;
}

export function decodeBondingCurve(bytes: Uint8Array): BondingCurveAccount | null {
  if (!hasDiscriminator(bytes, "17b7f83760d8ac60")) return null;
  try {
    const r = new ByteReader(bytes, 8);
    const out = {
      virtualToken: r.u64(),
      virtualQuote: r.u64(),
      realToken: r.u64(),
      realQuote: r.u64(),
      supply: r.u64(),
      complete: r.bool(),
      creator: r.pubkey(),
      mayhem: false,
      quoteMint: "11111111111111111111111111111111",
    };
    // Accounts created before these fields existed are shorter; keep the defaults then.
    if (r.remaining >= 2 + 32) {
      out.mayhem = r.bool();
      r.bool();
      out.quoteMint = r.pubkey();
    }
    return out;
  } catch {
    return null;
  }
}

export interface PoolAccount {
  index: number;
  creator: string;
  baseMint: string;
  quoteMint: string;
  baseVault: string;
  quoteVault: string;
  coinCreator: string | null;
  virtualQuote: number;
}

export function decodePool(bytes: Uint8Array): PoolAccount | null {
  if (!hasDiscriminator(bytes, "f19a6d0411b16dbc")) return null;
  try {
    const r = new ByteReader(bytes, 8);
    r.u8();
    const index = r.u16();
    const creator = r.pubkey();
    const baseMint = r.pubkey();
    const quoteMint = r.pubkey();
    r.pubkey();
    const baseVault = r.pubkey();
    const quoteVault = r.pubkey();
    r.u64();
    let coinCreator: string | null = null;
    let virtualQuote = 0;
    if (r.remaining >= 32 + 2 + 16) {
      coinCreator = r.pubkey();
      r.bool();
      r.bool();
      virtualQuote = r.i128();
    }
    return { index, creator, baseMint, quoteMint, baseVault, quoteVault, coinCreator, virtualQuote };
  } catch {
    return null;
  }
}

/** `amount` of an SPL Token or Token-2022 account: mint (32), owner (32), then the u64. */
export function tokenAccountAmount(bytes: Uint8Array): number | null {
  if (bytes.length < 72) return null;
  return new ByteReader(bytes, 64).u64();
}

const METAPLEX_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

export function metaplexMetadataAddress(mint: string): string {
  return findProgramAddress([new TextEncoder().encode("metadata"), decodeBase58(METAPLEX_PROGRAM), decodeBase58(mint)], METAPLEX_PROGRAM);
}

export interface BasicMetadata {
  name: string;
  symbol: string;
  uri: string;
}

const clean = (value: string) => value.replace(/\0/g, "").trim();

/** Metaplex `Metadata` account: key, update authority, mint, then name, symbol and uri. */
export function decodeMetaplexMetadata(bytes: Uint8Array): BasicMetadata | null {
  try {
    const r = new ByteReader(bytes, 1 + 32 + 32);
    return { name: clean(r.string()), symbol: clean(r.string()), uri: clean(r.string()) };
  } catch {
    return null;
  }
}

/**
 * Name, symbol and URI from a `jsonParsed` Token-2022 mint: pump coins created with `create_v2`
 * keep them in the token-metadata extension instead of a Metaplex account.
 */
export function parsedMintMetadata(parsed: unknown): BasicMetadata | null {
  const info = (parsed as { parsed?: { info?: { extensions?: unknown } } } | null)?.parsed?.info;
  if (!info || !Array.isArray(info.extensions)) return null;
  for (const extension of info.extensions as { extension?: string; state?: Record<string, unknown> }[]) {
    const state = extension.state;
    if (extension.extension === "tokenMetadata" && state && typeof state.name === "string") {
      return { name: clean(state.name), symbol: clean(String(state.symbol ?? "")), uri: clean(String(state.uri ?? "")) };
    }
  }
  return null;
}
