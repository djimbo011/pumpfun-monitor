import { decodeBase64 } from "./base64.ts";
import { ByteReader } from "./reader.ts";

/**
 * Event layouts of the pump bonding-curve program and the PumpSwap AMM, transcribed from the
 * IDLs in pump-fun/pump-public-docs (commit e244b35, 28 Nov 2026). Anchor emits each event as
 * a "Program data:" log line: base64 of an 8-byte discriminator followed by the Borsh fields.
 *
 * Programs append fields over time, so every layout is split in two: the `required` prefix the
 * dashboard cannot work without, and `optional` trailing fields that older events may lack.
 * Bytes after the last known field are ignored, because a newer program may have appended more.
 */

type Scalar = "u8" | "bool" | "u16" | "u32" | "u64" | "i64" | "i128" | "pubkey" | "string";
/** A vec of fixed-size items that the dashboard skips; the decoded value is its length. */
type SkippedVec = { readonly skipVec: number };
type FieldType = Scalar | SkippedVec;
type Field = readonly [name: string, type: FieldType];

type ValueOf<T extends FieldType> = T extends "bool" ? boolean : T extends "pubkey" | "string" ? string : number;
type FieldsOf<S extends readonly Field[]> = { [F in S[number] as F[0]]: ValueOf<F[1]> };

interface Layout<Kind extends string, R extends readonly Field[], O extends readonly Field[]> {
  readonly kind: Kind;
  readonly discriminator: string;
  readonly required: R;
  readonly optional: O;
}

function layout<Kind extends string, const R extends readonly Field[], const O extends readonly Field[]>(
  kind: Kind,
  discriminator: string,
  required: R,
  optional: O,
): Layout<Kind, R, O> {
  return { kind, discriminator, required, optional };
}

export type EventOf<L> = L extends Layout<infer Kind, infer R, infer O> ? { kind: Kind } & FieldsOf<R> & Partial<FieldsOf<O>> : never;

const SHAREHOLDER_SIZE = 32 + 2;

export const CREATE = layout(
  "create",
  "1b72a94ddeeb6376",
  [
    ["name", "string"],
    ["symbol", "string"],
    ["uri", "string"],
    ["mint", "pubkey"],
    ["bondingCurve", "pubkey"],
    ["user", "pubkey"],
    ["creator", "pubkey"],
    ["timestamp", "i64"],
    ["virtualTokenReserves", "u64"],
    ["virtualSolReserves", "u64"],
    ["realTokenReserves", "u64"],
    ["tokenTotalSupply", "u64"],
  ],
  [
    ["tokenProgram", "pubkey"],
    ["isMayhemMode", "bool"],
    ["isCashbackEnabled", "bool"],
    ["quoteMint", "pubkey"],
    ["virtualQuoteReserves", "u64"],
    ["creatorFeeBps", "u64"],
    ["isHolderReward", "bool"],
    ["depth", "u8"],
  ],
);

export const TRADE = layout(
  "trade",
  "bddb7fd34ee661ee",
  [
    ["mint", "pubkey"],
    ["solAmount", "u64"],
    ["tokenAmount", "u64"],
    ["isBuy", "bool"],
    ["user", "pubkey"],
    ["timestamp", "i64"],
    ["virtualSolReserves", "u64"],
    ["virtualTokenReserves", "u64"],
    ["realSolReserves", "u64"],
    ["realTokenReserves", "u64"],
  ],
  [
    ["feeRecipient", "pubkey"],
    ["feeBasisPoints", "u64"],
    ["fee", "u64"],
    ["creator", "pubkey"],
    ["creatorFeeBasisPoints", "u64"],
    ["creatorFee", "u64"],
    ["trackVolume", "bool"],
    ["totalUnclaimedTokens", "u64"],
    ["totalClaimedTokens", "u64"],
    ["currentSolVolume", "u64"],
    ["lastUpdateTimestamp", "i64"],
    ["ixName", "string"],
    ["mayhemMode", "bool"],
    ["cashbackFeeBasisPoints", "u64"],
    ["cashback", "u64"],
    ["buybackFeeBasisPoints", "u64"],
    ["buybackFee", "u64"],
    ["shareholders", { skipVec: SHAREHOLDER_SIZE }],
    ["quoteMint", "pubkey"],
    ["quoteAmount", "u64"],
    ["virtualQuoteReserves", "u64"],
    ["realQuoteReserves", "u64"],
  ],
);

export const COMPLETE = layout(
  "complete",
  "5f72619cd42e9808",
  [
    ["user", "pubkey"],
    ["mint", "pubkey"],
    ["bondingCurve", "pubkey"],
    ["timestamp", "i64"],
  ],
  [["quoteMint", "pubkey"]],
);

export const MIGRATION = layout(
  "migration",
  "bde95db95c94ea94",
  [
    ["user", "pubkey"],
    ["mint", "pubkey"],
    ["mintAmount", "u64"],
    ["solAmount", "u64"],
    ["poolMigrationFee", "u64"],
    ["bondingCurve", "pubkey"],
    ["timestamp", "i64"],
    ["pool", "pubkey"],
  ],
  [["quoteMint", "pubkey"]],
);

/** Pool reserves in PumpSwap trade events are the values the trade was priced on (before it). */
export const POOL_BUY = layout(
  "poolBuy",
  "67f4521f2cf57777",
  [
    ["timestamp", "i64"],
    ["baseAmountOut", "u64"],
    ["maxQuoteAmountIn", "u64"],
    ["userBaseTokenReserves", "u64"],
    ["userQuoteTokenReserves", "u64"],
    ["poolBaseTokenReserves", "u64"],
    ["poolQuoteTokenReserves", "u64"],
    ["quoteAmountIn", "u64"],
    ["lpFeeBasisPoints", "u64"],
    ["lpFee", "u64"],
    ["protocolFeeBasisPoints", "u64"],
    ["protocolFee", "u64"],
    ["quoteAmountInWithLpFee", "u64"],
    ["userQuoteAmountIn", "u64"],
    ["pool", "pubkey"],
    ["user", "pubkey"],
  ],
  [
    ["userBaseTokenAccount", "pubkey"],
    ["userQuoteTokenAccount", "pubkey"],
    ["protocolFeeRecipient", "pubkey"],
    ["protocolFeeRecipientTokenAccount", "pubkey"],
    ["coinCreator", "pubkey"],
    ["coinCreatorFeeBasisPoints", "u64"],
    ["coinCreatorFee", "u64"],
    ["trackVolume", "bool"],
    ["totalUnclaimedTokens", "u64"],
    ["totalClaimedTokens", "u64"],
    ["currentSolVolume", "u64"],
    ["lastUpdateTimestamp", "i64"],
    ["minBaseAmountOut", "u64"],
    ["ixName", "string"],
    ["cashbackFeeBasisPoints", "u64"],
    ["cashback", "u64"],
    ["buybackFeeBasisPoints", "u64"],
    ["buybackFee", "u64"],
    ["virtualQuoteReserves", "i128"],
  ],
);

export const POOL_SELL = layout(
  "poolSell",
  "3e2f370aa503dc2a",
  [
    ["timestamp", "i64"],
    ["baseAmountIn", "u64"],
    ["minQuoteAmountOut", "u64"],
    ["userBaseTokenReserves", "u64"],
    ["userQuoteTokenReserves", "u64"],
    ["poolBaseTokenReserves", "u64"],
    ["poolQuoteTokenReserves", "u64"],
    ["quoteAmountOut", "u64"],
    ["lpFeeBasisPoints", "u64"],
    ["lpFee", "u64"],
    ["protocolFeeBasisPoints", "u64"],
    ["protocolFee", "u64"],
    ["quoteAmountOutWithoutLpFee", "u64"],
    ["userQuoteAmountOut", "u64"],
    ["pool", "pubkey"],
    ["user", "pubkey"],
  ],
  [
    ["userBaseTokenAccount", "pubkey"],
    ["userQuoteTokenAccount", "pubkey"],
    ["protocolFeeRecipient", "pubkey"],
    ["protocolFeeRecipientTokenAccount", "pubkey"],
    ["coinCreator", "pubkey"],
    ["coinCreatorFeeBasisPoints", "u64"],
    ["coinCreatorFee", "u64"],
    ["cashbackFeeBasisPoints", "u64"],
    ["cashback", "u64"],
    ["buybackFeeBasisPoints", "u64"],
    ["buybackFee", "u64"],
    ["virtualQuoteReserves", "i128"],
  ],
);

export const POOL_CREATE = layout(
  "poolCreate",
  "b1310cd2a076a774",
  [
    ["timestamp", "i64"],
    ["index", "u16"],
    ["creator", "pubkey"],
    ["baseMint", "pubkey"],
    ["quoteMint", "pubkey"],
    ["baseMintDecimals", "u8"],
    ["quoteMintDecimals", "u8"],
    ["baseAmountIn", "u64"],
    ["quoteAmountIn", "u64"],
    ["poolBaseAmount", "u64"],
    ["poolQuoteAmount", "u64"],
    ["minimumLiquidity", "u64"],
    ["initialLiquidity", "u64"],
    ["lpTokenAmountOut", "u64"],
    ["poolBump", "u8"],
    ["pool", "pubkey"],
  ],
  [
    ["lpMint", "pubkey"],
    ["userBaseTokenAccount", "pubkey"],
    ["userQuoteTokenAccount", "pubkey"],
    ["coinCreator", "pubkey"],
    ["isMayhemMode", "bool"],
  ],
);

const LIQUIDITY_FIELDS = [
  ["poolBaseTokenReserves", "u64"],
  ["poolQuoteTokenReserves", "u64"],
] as const;

export const POOL_DEPOSIT = layout(
  "poolDeposit",
  "78f83d531f8e6b90",
  [
    ["timestamp", "i64"],
    ["lpTokenAmountOut", "u64"],
    ["maxBaseAmountIn", "u64"],
    ["maxQuoteAmountIn", "u64"],
    ["userBaseTokenReserves", "u64"],
    ["userQuoteTokenReserves", "u64"],
    ...LIQUIDITY_FIELDS,
    ["baseAmountIn", "u64"],
    ["quoteAmountIn", "u64"],
    ["lpMintSupply", "u64"],
    ["pool", "pubkey"],
    ["user", "pubkey"],
  ],
  [],
);

export const POOL_WITHDRAW = layout(
  "poolWithdraw",
  "1609851aa02c47c0",
  [
    ["timestamp", "i64"],
    ["lpTokenAmountIn", "u64"],
    ["minBaseAmountOut", "u64"],
    ["minQuoteAmountOut", "u64"],
    ["userBaseTokenReserves", "u64"],
    ["userQuoteTokenReserves", "u64"],
    ...LIQUIDITY_FIELDS,
    ["baseAmountOut", "u64"],
    ["quoteAmountOut", "u64"],
    ["lpMintSupply", "u64"],
    ["pool", "pubkey"],
    ["user", "pubkey"],
  ],
  [],
);

export type CreateEvent = EventOf<typeof CREATE>;
export type TradeEvent = EventOf<typeof TRADE>;
export type CompleteEvent = EventOf<typeof COMPLETE>;
export type MigrationEvent = EventOf<typeof MIGRATION>;
export type PoolBuyEvent = EventOf<typeof POOL_BUY>;
export type PoolSellEvent = EventOf<typeof POOL_SELL>;
export type PoolCreateEvent = EventOf<typeof POOL_CREATE>;
export type PoolDepositEvent = EventOf<typeof POOL_DEPOSIT>;
export type PoolWithdrawEvent = EventOf<typeof POOL_WITHDRAW>;

export type ProgramEvent =
  CreateEvent | TradeEvent | CompleteEvent | MigrationEvent | PoolBuyEvent | PoolSellEvent | PoolCreateEvent | PoolDepositEvent | PoolWithdrawEvent;

type AnyLayout = Layout<string, readonly Field[], readonly Field[]>;
const LAYOUTS: readonly AnyLayout[] = [CREATE, TRADE, COMPLETE, MIGRATION, POOL_BUY, POOL_SELL, POOL_CREATE, POOL_DEPOSIT, POOL_WITHDRAW];
const BY_DISCRIMINATOR = new Map(LAYOUTS.map((l) => [l.discriminator, l]));

function readField(reader: ByteReader, type: FieldType): number | boolean | string {
  if (typeof type === "object") return reader.skipVec(type.skipVec);
  switch (type) {
    case "u8":
      return reader.u8();
    case "bool":
      return reader.bool();
    case "u16":
      return reader.u16();
    case "u32":
      return reader.u32();
    case "u64":
      return reader.u64();
    case "i64":
      return reader.i64();
    case "i128":
      return reader.i128();
    case "pubkey":
      return reader.pubkey();
    case "string":
      return reader.string();
  }
}

function discriminatorOf(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < 8; i++) hex += bytes[i]!.toString(16).padStart(2, "0");
  return hex;
}

/**
 * Decodes one Anchor event. Returns null for events the dashboard does not use and for
 * events too short to hold their required fields.
 */
export function decodeEvent(bytes: Uint8Array): ProgramEvent | null {
  if (bytes.length < 8) return null;
  const spec = BY_DISCRIMINATOR.get(discriminatorOf(bytes));
  if (!spec) return null;
  const reader = new ByteReader(bytes, 8);
  const out: Record<string, number | boolean | string> = { kind: spec.kind };
  try {
    for (const [name, type] of spec.required) out[name] = readField(reader, type);
  } catch {
    return null;
  }
  try {
    for (const [name, type] of spec.optional) out[name] = readField(reader, type);
  } catch {
    // An older program version ended the event here; the remaining fields stay undefined.
  }
  return out as unknown as ProgramEvent;
}

const DATA_PREFIX = "Program data: ";

/** Decodes every known event in a transaction's log lines, in execution order. */
export function decodeLogs(logs: readonly string[]): ProgramEvent[] {
  const events: ProgramEvent[] = [];
  for (const line of logs) {
    if (!line.startsWith(DATA_PREFIX)) continue;
    const bytes = decodeBase64(line.slice(DATA_PREFIX.length));
    const event = bytes && decodeEvent(bytes);
    if (event) events.push(event);
  }
  return events;
}

/** The relay forwards only these lines; everything else in a transaction's logs is dropped. */
export function isEventLine(line: string): boolean {
  return line.startsWith(DATA_PREFIX);
}
