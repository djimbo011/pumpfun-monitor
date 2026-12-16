import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { decodeBase58, encodeBase58 } from "./base58.ts";
import { DEFAULT_PUBKEY, NATIVE_MINT, PUMP_AMM_PROGRAM, PUMP_PROGRAM } from "./programs.ts";

const MARKER = new TextEncoder().encode("ProgramDerivedAddress");
const text = (value: string) => new TextEncoder().encode(value);

function isOnCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.Point.fromBytes(bytes, true);
    return true;
  } catch {
    return false;
  }
}

/** Solana's `find_program_address`: the first bump from 255 down whose hash is off the curve. */
export function findProgramAddress(seeds: readonly Uint8Array[], programId: string): string {
  const program = decodeBase58(programId);
  const size = seeds.reduce((sum, seed) => sum + seed.length, 0) + 1 + program.length + MARKER.length;
  const buffer = new Uint8Array(size);
  let offset = 0;
  for (const seed of seeds) {
    buffer.set(seed, offset);
    offset += seed.length;
  }
  const bumpAt = offset;
  buffer.set(program, bumpAt + 1);
  buffer.set(MARKER, bumpAt + 1 + program.length);
  for (let bump = 255; bump >= 0; bump--) {
    buffer[bumpAt] = bump;
    const hash = sha256(buffer);
    if (!isOnCurve(hash)) return encodeBase58(hash);
  }
  throw new Error("no off-curve bump found");
}

export function bondingCurveAddress(mint: string): string {
  return findProgramAddress([text("bonding-curve"), decodeBase58(mint)], PUMP_PROGRAM);
}

export function poolAuthorityAddress(mint: string): string {
  return findProgramAddress([text("pool-authority"), decodeBase58(mint)], PUMP_PROGRAM);
}

/**
 * The PumpSwap pool that pump's `migrate` creates for a coin: index 0, created by the
 * coin's pool-authority PDA. SOL-paired coins migrate into a wrapped-SOL pool.
 */
export function canonicalPoolAddress(mint: string, quoteMint: string = NATIVE_MINT): string {
  const quote = quoteMint === DEFAULT_PUBKEY ? NATIVE_MINT : quoteMint;
  return findProgramAddress(
    [text("pool"), new Uint8Array([0, 0]), decodeBase58(poolAuthorityAddress(mint)), decodeBase58(mint), decodeBase58(quote)],
    PUMP_AMM_PROGRAM,
  );
}
