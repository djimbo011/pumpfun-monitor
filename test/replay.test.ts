import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Engine } from "../src/core/engine/engine.ts";
import { defaultSettings, REPLAY_SOURCE } from "../src/core/settings.ts";
import type { Snapshot } from "../src/core/types.ts";
import type { RecordingHeader, RecordingLine, Stream } from "../src/sources/inputs.ts";
import type { Recording } from "../src/sources/replay.ts";
import { fetchRecording, parseRecording, ReplayStream } from "../src/sources/replay.ts";
import { EngineHost, resolveEndpoint } from "../src/worker/host.ts";
import type { HostEvent } from "../src/worker/protocol.ts";
import { MINT, createLine, tradeLine, tx } from "./helpers.ts";

const T0 = Date.UTC(2026, 11, 15, 14, 0, 0);
const SECOND = 1_000;

function recording(): Recording {
  const header: RecordingHeader = { format: "curvewatch-replay", version: 1, startedAt: T0, endpoint: "test", durationMs: 60 * SECOND };
  const lines: RecordingLine[] = [
    { t: 1 * SECOND, kind: "price", mint: "So11111111111111111111111111111111111111112", usd: 55 },
    { t: 2 * SECOND, kind: "tx", tx: tx(createLine(T0 + 2 * SECOND)) },
    ...Array.from({ length: 10 }, (_, i): RecordingLine => ({
      t: (10 + i * 5) * SECOND,
      kind: "tx",
      tx: tx(tradeLine(T0 + (10 + i * 5) * SECOND, { buy: true, sol: 1, tokens: 30e12, sold: 30e12 * (i + 1) })),
    })),
  ];
  return { header, lines };
}

const toText = (r: Recording) => [JSON.stringify(r.header), ...r.lines.map((l) => JSON.stringify(l))].join("\n") + "\n";
const dataUrl = (bytes: Uint8Array) => `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;

describe("recordings", () => {
  it("parses the header and sorts lines by time", () => {
    const r = recording();
    const shuffled = { ...r, lines: [...r.lines].reverse() };
    const parsed = parseRecording(toText(shuffled));
    expect(parsed.header.startedAt).toBe(T0);
    expect(parsed.lines.map((l) => l.t)).toEqual(r.lines.map((l) => l.t));
  });

  it("rejects files that are not recordings", () => {
    expect(() => parseRecording('{"format":"other"}\n')).toThrow("not a Curvewatch recording");
  });

  it("downloads gzipped and plain recordings alike", async () => {
    const text = toText(recording());
    const gz = await fetchRecording(dataUrl(gzipSync(text)));
    const plain = await fetchRecording(dataUrl(new TextEncoder().encode(text)));
    expect(gz.lines).toHaveLength(12);
    expect(plain.lines).toEqual(gz.lines);
  });
});

describe("replay stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 20));
  });
  afterEach(() => vi.useRealTimers());

  async function playing(speed = 1) {
    const engine = new Engine(defaultSettings());
    const stream = new ReplayStream(engine, () => Promise.resolve(recording()), { speed });
    stream.start();
    await vi.advanceTimersByTimeAsync(0);
    return { engine, stream };
  }

  it("feeds lines on the recording's clock", async () => {
    const { engine, stream } = await playing();
    expect(stream.status().state).toBe("replaying");
    await vi.advanceTimersByTimeAsync(3 * SECOND);
    expect(stream.now()).toBe(T0 + 3 * SECOND);
    expect(engine.tokens.get(MINT)?.launchedAt).not.toBeNull();
    expect(engine.tokens.get(MINT)?.trades).toBe(0);
    await vi.advanceTimersByTimeAsync(12 * SECOND);
    expect(engine.tokens.get(MINT)?.trades).toBe(2);
  });

  it("pauses, resumes and changes speed without losing its place", async () => {
    const { engine, stream } = await playing();
    await vi.advanceTimersByTimeAsync(16 * SECOND);
    stream.pause();
    await vi.advanceTimersByTimeAsync(30 * SECOND);
    expect(stream.status().replay).toMatchObject({ position: 16 * SECOND, paused: true });
    expect(engine.tokens.get(MINT)?.trades).toBe(2);
    stream.resume();
    stream.setSpeed(4);
    await vi.advanceTimersByTimeAsync(5 * SECOND);
    expect(stream.status().replay?.position).toBe(36 * SECOND);
    expect(engine.tokens.get(MINT)?.trades).toBe(6);
  });

  it("seeks back by replaying into an empty engine, without announcing old alerts", async () => {
    const { engine, stream } = await playing(8);
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    expect(stream.status().state).toBe("finished");
    expect(engine.tokens.get(MINT)?.trades).toBe(10);
    stream.seek(20 * SECOND);
    expect(engine.tokens.get(MINT)?.trades).toBe(3);
    expect(engine.alerts.takeFresh()).toEqual([]);
    expect(stream.status().replay?.paused).toBe(true);
    stream.resume();
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    expect(engine.tokens.get(MINT)?.trades).toBe(10);
  });

  it("reports a failed download", async () => {
    const engine = new Engine(defaultSettings());
    const stream = new ReplayStream(engine, () => Promise.reject(new Error("recording: HTTP 404")));
    stream.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(stream.status()).toMatchObject({ state: "offline", error: "recording: HTTP 404" });
  });
});

describe("engine host", () => {
  it("resolves relative endpoints against the page", () => {
    expect(resolveEndpoint("/rpc", "https://example.org/app/", true)).toBe("wss://example.org/rpc");
    expect(resolveEndpoint("/rpc", "http://localhost:5173/")).toBe("http://localhost:5173/rpc");
    expect(resolveEndpoint("replay/a.gz", "https://user.github.io/pumpfun-monitor/")).toBe("https://user.github.io/pumpfun-monitor/replay/a.gz");
    expect(resolveEndpoint("wss://rpc.example/ws", "https://example.org/", true)).toBe("wss://rpc.example/ws");
  });

  it("answers commands with snapshots and rebuilds the stream only when the source changes", () => {
    const events: HostEvent[] = [];
    const built: string[] = [];
    const host = new EngineHost(
      (event) => events.push(event),
      (_engine, source): Stream => {
        built.push(source.kind);
        return {
          start() {},
          stop() {},
          now: () => T0,
          tick() {},
          status: () => ({
            kind: source.kind,
            label: "",
            endpoint: "",
            state: "live",
            since: T0,
            reconnects: 0,
            gaps: 0,
            missedSlots: 0,
            lastEventAt: null,
            lastSlot: null,
            subscriptions: 0,
            error: null,
            replay: null,
          }),
        };
      },
    );
    const settings = defaultSettings();
    host.handle({ type: "init", settings, base: "http://localhost/" });
    const last = () => (events.at(-1) as { snapshot: Snapshot }).snapshot;
    expect(last().status.state).toBe("live");
    host.handle({ type: "settings", settings: { ...settings, unit: "sol" } });
    expect(built).toEqual(["rpc"]);
    host.handle({ type: "settings", settings: { ...settings, source: REPLAY_SOURCE } });
    expect(built).toEqual(["rpc", "replay"]);
    host.handle({ type: "select", mint: MINT });
    expect(last().detail).toBeNull();
    host.dispose();
    expect(events.every((e) => e.type === "snapshot")).toBe(true);
  });
});
