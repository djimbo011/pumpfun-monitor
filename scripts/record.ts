/**
 * Records a live session into a replay file: every input the engine receives (transactions,
 * prices, account reads, metadata) with its time offset, as gzipped NDJSON.
 *
 *   node scripts/record.ts --seconds 240 --out public/replay/session.ndjson.gz
 *
 * Talks to the RPC directly (no relay needed); set RPC_WS / RPC_HTTP to use another endpoint.
 * Recording through a local relay gets its redundant upstream connections; pass --endpoint to
 * name the real upstream in the file, since the replay bar shows it:
 *
 *   RPC_WS=ws://127.0.0.1:8787/rpc RPC_HTTP=http://127.0.0.1:8787/rpc \
 *     node scripts/record.ts --endpoint "api.mainnet-beta.solana.com via the relay"
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { Engine } from "../src/core/engine/engine.ts";
import { buildSnapshot } from "../src/core/engine/views.ts";
import { defaultSettings } from "../src/core/settings.ts";
import type { RecordingHeader, RecordingLine } from "../src/sources/inputs.ts";
import { LiveStream } from "../src/sources/live.ts";
import { coinsOnScreen } from "../src/worker/host.ts";

const { values } = parseArgs({
  options: {
    seconds: { type: "string", default: "240" },
    out: { type: "string", default: "recordings/session.ndjson.gz" },
    gateway: { type: "string", default: "https://ipfs.io/ipfs/" },
    endpoint: { type: "string" },
  },
});

const wsUrl = process.env.RPC_WS ?? "wss://api.mainnet-beta.solana.com";
const httpUrl = process.env.RPC_HTTP ?? "https://api.mainnet-beta.solana.com";
const seconds = Number(values.seconds);
const settings = defaultSettings();
settings.ipfsGateway = values.gateway;
const engine = new Engine(settings);
const startedAt = Date.now();
const lines: RecordingLine[] = [];
const stream = new LiveStream(engine, { wsUrl, httpUrl, label: "Recorder" }, (input, at) => lines.push({ t: at - startedAt, ...input }));

stream.start();
const timer = setInterval(() => {
  const now = stream.now();
  const snapshot = buildSnapshot(engine, now, stream.status(), null);
  const visible = coinsOnScreen(snapshot, settings, null);
  stream.tick(visible);
  const s = snapshot.status;
  process.stdout.write(
    `\r${Math.round((now - startedAt) / 1000)}s  lines ${lines.length}  coins ${engine.tokens.size}  pools ${engine.trackedPools.size}  ` +
      `trades/s ${snapshot.rates.tradesPerSecond.toFixed(0)}  ${s.state} reconnects ${s.reconnects} gaps ${s.gaps}   `,
  );
}, 1000);

setTimeout(() => {
  clearInterval(timer);
  stream.stop();
  const header: RecordingHeader = {
    format: "curvewatch-replay",
    version: 1,
    startedAt,
    endpoint: values.endpoint ?? new URL(wsUrl).host,
    durationMs: Date.now() - startedAt,
  };
  const text = [JSON.stringify(header), ...lines.map((line) => JSON.stringify(line))].join("\n") + "\n";
  writeFileSync(values.out, gzipSync(text, { level: 9 }));
  const kinds = lines.reduce<Record<string, number>>((acc, l) => ((acc[l.kind] = (acc[l.kind] ?? 0) + 1), acc), {});
  console.info(`\nwrote ${values.out}: ${lines.length} lines, ${(text.length / 1e6).toFixed(1)} MB raw`, kinds);
  process.exit(0);
}, seconds * 1000);
