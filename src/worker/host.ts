import { Engine } from "../core/engine/engine.ts";
import { buildSnapshot } from "../core/engine/views.ts";
import type { Settings, SourceConfig } from "../core/settings.ts";
import { normalizeSettings } from "../core/settings.ts";
import type { Snapshot } from "../core/types.ts";
import type { Stream } from "../sources/inputs.ts";
import { LiveStream } from "../sources/live.ts";
import { ReplayStream, fetchRecording } from "../sources/replay.ts";
import type { HostCommand, HostEvent } from "./protocol.ts";

const SNAPSHOT_MS = 250;
const HIDDEN_SNAPSHOT_MS = 1_000;
const TICK_MS = 1_000;
/** Trades at the top of the tape whose coins count as on screen (for metadata lookups). */
const TAPE_ON_SCREEN = 30;

/** Resolves a configured endpoint against the page; websocket endpoints get a ws(s) scheme. */
export function resolveEndpoint(url: string, base: string, websocket = false): string {
  const resolved = new URL(url, base);
  if (websocket && resolved.protocol === "http:") resolved.protocol = "ws:";
  if (websocket && resolved.protocol === "https:") resolved.protocol = "wss:";
  return resolved.toString();
}

export type StreamFactory = (engine: Engine, source: SourceConfig, base: string) => Stream;

export const createStream: StreamFactory = (engine, source, base) => {
  if (source.kind === "replay") {
    const url = resolveEndpoint(source.url, base);
    return new ReplayStream(engine, () => fetchRecording(url), { speed: source.speed });
  }
  return new LiveStream(engine, {
    wsUrl: resolveEndpoint(source.wsUrl, base, true),
    httpUrl: resolveEndpoint(source.httpUrl, base),
    label: source.label,
  });
};

const sourceKey = (source: SourceConfig) => (source.kind === "replay" ? `replay ${source.url}` : `rpc ${source.wsUrl} ${source.httpUrl}`);

/**
 * Runs the engine and its data source off the main thread. The page sends commands; the host
 * answers with a full snapshot four times a second (once a second while the page is hidden).
 * Kept free of worker globals so tests can drive it directly.
 */
export class EngineHost {
  private engine: Engine | null = null;
  private stream: Stream | null = null;
  /** Source the settings ask for, and the source the running stream was built for. */
  private currentSource = "";
  private streamSource = "";
  private base = "";
  private selected: string | null = null;
  private hidden = false;
  private lastPublish = 0;
  private onScreen = new Set<string>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private readonly post: (event: HostEvent) => void;
  private readonly factory: StreamFactory;

  constructor(post: (event: HostEvent) => void, factory: StreamFactory = createStream) {
    this.post = post;
    this.factory = factory;
  }

  handle(command: HostCommand): void {
    try {
      this.dispatch(command);
    } catch (error) {
      this.post({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }

  private dispatch(command: HostCommand): void {
    switch (command.type) {
      case "init":
        this.base = command.base;
        this.applySettings(command.settings);
        this.startTimers();
        return;
      case "settings":
        return this.applySettings(command.settings);
      case "select":
        this.selected = command.mint;
        return this.publish(true);
      case "visibility":
        this.hidden = command.hidden;
        return;
      case "restart":
        return this.restartStream();
      case "replay":
        if (this.stream instanceof ReplayStream) {
          if (command.action === "pause") this.stream.pause();
          else this.stream.resume();
        }
        return this.publish(true);
      case "seek":
        if (this.stream instanceof ReplayStream) this.stream.seek(command.position);
        return this.publish(true);
      case "clearAlerts":
        this.engine?.alerts.clear();
        return this.publish(true);
    }
  }

  dispose(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    this.stream?.stop();
    this.stream = null;
  }

  private applySettings(input: Settings): void {
    const settings = normalizeSettings(input);
    if (!this.engine) this.engine = new Engine(settings);
    else this.engine.configure(settings);
    const key = sourceKey(settings.source);
    if (key !== this.currentSource) {
      this.currentSource = key;
      this.restartStream();
    } else if (settings.source.kind === "replay" && this.stream instanceof ReplayStream) {
      this.stream.setSpeed(settings.source.speed);
    }
    this.publish(true);
  }

  private restartStream(): void {
    const engine = this.engine;
    if (!engine) return;
    // The same recording plays again from the start without downloading it twice.
    if (this.stream instanceof ReplayStream && this.streamSource === this.currentSource) return this.stream.restart();
    this.stream?.stop();
    engine.reset();
    this.stream = this.factory(engine, engine.settings.source, this.base);
    this.streamSource = this.currentSource;
    this.stream.start();
  }

  private startTimers(): void {
    if (this.timers.length > 0) return;
    this.timers.push(setInterval(() => this.publish(false), SNAPSHOT_MS));
    this.timers.push(
      setInterval(() => {
        try {
          this.stream?.tick(this.onScreen);
        } catch (error) {
          this.post({ type: "error", message: error instanceof Error ? error.message : String(error) });
        }
      }, TICK_MS),
    );
  }

  private publish(force: boolean): void {
    const engine = this.engine;
    const stream = this.stream;
    if (!engine || !stream) return;
    const wall = Date.now();
    if (!force && wall - this.lastPublish < (this.hidden ? HIDDEN_SNAPSHOT_MS : SNAPSHOT_MS) - 20) return;
    this.lastPublish = wall;
    const snapshot = buildSnapshot(engine, stream.now(), stream.status(), this.selected);
    this.onScreen = coinsOnScreen(snapshot, engine.settings, this.selected);
    this.post({ type: "snapshot", snapshot });
  }
}

/** Coins the page is showing, which the live source keeps fresh (names, images, pruning). */
export function coinsOnScreen(snapshot: Snapshot, settings: Settings, selected: string | null): Set<string> {
  const mints = new Set<string>();
  for (const row of snapshot.table.rows) mints.add(row.mint);
  for (const row of snapshot.launches) mints.add(row.mint);
  for (const trade of snapshot.tape.slice(0, TAPE_ON_SCREEN)) mints.add(trade.mint);
  for (const item of snapshot.happenings) mints.add(item.mint);
  for (const token of settings.watchlist.tokens) mints.add(token.mint);
  if (selected) mints.add(selected);
  return mints;
}
