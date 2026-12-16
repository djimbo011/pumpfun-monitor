import type { Engine, TxLogs } from "../core/engine/engine.ts";
import type { BondingCurveAccount } from "../core/protocol/accounts.ts";
import type { StreamStatus } from "../core/types.ts";
import type { UriMetadata } from "./offchain.ts";

/**
 * Everything that reaches the engine from outside. Live streams produce these from RPC and HTTP;
 * the recorder writes them to a file with their time offsets; a replay feeds the same values
 * back, so a recorded session behaves exactly like the live one did.
 */
export type EngineInput =
  | { kind: "tx"; tx: TxLogs }
  | { kind: "price"; mint: string; usd: number; decimals?: number }
  | { kind: "pool"; address: string; mint: string; quoteMint: string; vaultBase: number; vaultQuote: number; virtualQuote: number }
  | { kind: "curve"; mint: string; state: BondingCurveAccount }
  | { kind: "meta"; mint: string; name: string; symbol: string; uri: string }
  | { kind: "uri"; mint: string; data: UriMetadata | null };

export function applyInput(engine: Engine, input: EngineInput, now: number): void {
  switch (input.kind) {
    case "tx":
      return engine.ingest(input.tx, now);
    case "price":
      return engine.quotes.setUsdPrice(input.mint, input.usd, input.decimals);
    case "pool":
      return engine.seedPool(input.address, input.mint, input.quoteMint, input.vaultBase, input.vaultQuote, input.virtualQuote, now);
    case "curve":
      return engine.seedCurve(input.mint, input.state, now);
    case "meta":
      return engine.applyMetadata(input.mint, input);
    case "uri":
      return engine.applyUriJson(input.mint, input.data);
  }
}

/** A source of engine inputs: a live RPC stream or a replay of a recorded one. */
export interface Stream {
  start(): void;
  stop(): void;
  /** Engine time: wall time when live, the recording's time during a replay. */
  now(): number;
  status(): StreamStatus;
  /** Housekeeping, called about once a second with the coins currently on screen. */
  tick(visible: ReadonlySet<string>): void;
}

export interface RecordingHeader {
  format: "curvewatch-replay";
  version: 1;
  startedAt: number;
  endpoint: string;
  durationMs: number;
}

/** One line of a recording after the header. `t` is milliseconds since `startedAt`. */
export type RecordingLine = EngineInput & { t: number };
