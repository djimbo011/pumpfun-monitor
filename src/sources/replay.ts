import type { Engine } from "../core/engine/engine.ts";
import type { StreamStatus } from "../core/types.ts";
import type { RecordingHeader, RecordingLine, Stream } from "./inputs.ts";
import { applyInput } from "./inputs.ts";

export interface Recording {
  header: RecordingHeader;
  lines: RecordingLine[];
}

export function parseRecording(text: string): Recording {
  const rows = text.split("\n").filter((line) => line.trim() !== "");
  const header = JSON.parse(rows[0] ?? "{}") as RecordingHeader;
  if (header.format !== "curvewatch-replay" || header.version !== 1) throw new Error("not a Curvewatch recording");
  const lines = rows.slice(1).map((row) => JSON.parse(row) as RecordingLine);
  lines.sort((a, b) => a.t - b.t);
  return { header, lines };
}

const isGzip = (bytes: Uint8Array) => bytes[0] === 0x1f && bytes[1] === 0x8b;

/**
 * Downloads a recording. Static hosts serve `.gz` files either as raw gzip (GitHub Pages) or with
 * `Content-Encoding: gzip` (some dev servers, which the browser already decoded), so the bytes are
 * checked for the gzip header instead of trusting the response headers.
 */
export async function fetchRecording(url: string, init?: RequestInit): Promise<Recording> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`recording: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const text = isGzip(bytes)
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : new TextDecoder().decode(bytes);
  return parseRecording(text);
}

const STEP_MS = 100;

/**
 * Plays a recording through the engine at its original pace or faster, with pause and seek. The
 * engine's clock is the recording's clock, so ages, windows and alerts come out as they did live.
 */
export class ReplayStream implements Stream {
  private recording: Recording | null = null;
  private cursor = 0;
  /** Playback position at the last pause, seek or speed change, in recording milliseconds. */
  private basePosition = 0;
  /** Wall time when playback last resumed; null while paused or finished. */
  private resumedAt: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private error: string | null = null;
  private loading = false;
  private speed: number;
  private readonly engine: Engine;
  private readonly load: () => Promise<Recording>;
  private readonly label: string;

  constructor(engine: Engine, load: () => Promise<Recording>, options: { speed?: number; label?: string } = {}) {
    this.engine = engine;
    this.load = load;
    this.speed = options.speed ?? 1;
    this.label = options.label ?? "Recorded session";
  }

  start(): void {
    if (this.recording) return this.restart();
    this.loading = true;
    this.error = null;
    this.load()
      .then((recording) => {
        this.recording = recording;
        this.loading = false;
        this.restart();
      })
      .catch((error: unknown) => {
        this.loading = false;
        this.error = error instanceof Error ? error.message : String(error);
      });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Plays from the beginning with an empty engine. */
  restart(): void {
    if (!this.recording) return;
    this.engine.reset();
    this.cursor = 0;
    this.basePosition = 0;
    this.resumedAt = Date.now();
    this.run();
  }

  pause(): void {
    if (this.resumedAt === null) return;
    this.basePosition = this.position();
    this.resumedAt = null;
  }

  resume(): void {
    if (!this.recording || this.resumedAt !== null) return;
    if (this.finished()) return this.restart();
    this.resumedAt = Date.now();
    this.run();
  }

  setSpeed(speed: number): void {
    this.basePosition = this.position();
    if (this.resumedAt !== null) this.resumedAt = Date.now();
    this.speed = speed;
  }

  /**
   * Jumps to a position. Going back replays the recording from the start into an empty engine,
   * which takes a few hundred milliseconds for a long session. Alerts raised while skipping stay
   * in the log but are not announced.
   */
  seek(position: number): void {
    const recording = this.recording;
    if (!recording) return;
    const target = Math.min(recording.header.durationMs, Math.max(0, position));
    if (target < this.position()) {
      this.engine.reset();
      this.cursor = 0;
    }
    this.basePosition = target;
    if (this.resumedAt !== null) this.resumedAt = Date.now();
    this.advance();
    this.engine.alerts.takeFresh();
    if (this.resumedAt !== null) this.run();
  }

  private run(): void {
    this.timer ??= setInterval(() => this.advance(), STEP_MS);
    this.advance();
  }

  private position(): number {
    const duration = this.recording?.header.durationMs ?? 0;
    const running = this.resumedAt === null ? 0 : (Date.now() - this.resumedAt) * this.speed;
    return Math.min(duration, this.basePosition + running);
  }

  private finished(): boolean {
    const recording = this.recording;
    return recording !== null && this.cursor >= recording.lines.length && this.position() >= recording.header.durationMs;
  }

  now(): number {
    return (this.recording?.header.startedAt ?? Date.now()) + this.position();
  }

  /** Feeds every line due by the current playback position. */
  advance(): void {
    const recording = this.recording;
    if (!recording) return;
    const position = this.position();
    const start = recording.header.startedAt;
    while (this.cursor < recording.lines.length && recording.lines[this.cursor]!.t <= position) {
      const line = recording.lines[this.cursor++]!;
      applyInput(this.engine, line, start + line.t);
    }
    if (this.finished()) {
      this.basePosition = recording.header.durationMs;
      this.resumedAt = null;
      this.stop();
    }
  }

  status(): StreamStatus {
    const recording = this.recording;
    const finished = this.finished();
    return {
      kind: "replay",
      label: this.label,
      endpoint: recording?.header.endpoint ?? "",
      state: this.error ? "offline" : this.loading || !recording ? "connecting" : finished ? "finished" : "replaying",
      since: recording?.header.startedAt ?? Date.now(),
      reconnects: 0,
      gaps: 0,
      missedSlots: 0,
      lastEventAt: recording ? this.now() : null,
      lastSlot: null,
      subscriptions: 0,
      error: this.error,
      replay: recording
        ? { position: this.position(), duration: recording.header.durationMs, speed: this.speed, paused: this.resumedAt === null && !finished }
        : null,
    };
  }

  tick(visible: ReadonlySet<string>): void {
    if (this.recording) this.engine.prune(this.now(), visible);
  }
}
