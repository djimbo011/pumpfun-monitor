import type { Settings } from "../core/settings.ts";
import type { Snapshot } from "../core/types.ts";

/** Messages from the page to the engine worker. */
export type HostCommand =
  /** First message. `base` resolves relative endpoints such as "/rpc" or "replay/x.ndjson.gz". */
  | { type: "init"; settings: Settings; base: string }
  | { type: "settings"; settings: Settings }
  | { type: "select"; mint: string | null }
  /** The page is hidden: snapshots slow to one per second, alerts still arrive. */
  | { type: "visibility"; hidden: boolean }
  /** Reconnects a live source or replays a recording from the start. */
  | { type: "restart" }
  | { type: "replay"; action: "pause" | "resume" }
  | { type: "seek"; position: number }
  | { type: "clearAlerts" };

/** Messages from the engine worker to the page. */
export type HostEvent = { type: "snapshot"; snapshot: Snapshot } | { type: "error"; message: string };
