/**
 * Curvewatch relay: upstream Solana RPC connections shared by every dashboard, plus (with
 * --serve) the built dashboard itself.
 *
 *   node server/main.ts                 relay only, on 127.0.0.1:8787
 *   node server/main.ts --serve dist    relay and dashboard on one port
 *
 * Configuration comes from the environment; see .env.example and docs/configuration.md.
 */
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { WebSocketServer } from "ws";
import { Hub } from "./hub.ts";
import { RateLimiter, clientAddress, json, proxyRpc, serveStatic } from "./http.ts";

const PUBLIC_RPC_WS = "wss://api.mainnet-beta.solana.com";

const hostOf = (url: string) => URL.parse(url)?.host ?? url;

const { values } = parseArgs({ options: { serve: { type: "string" } } });
const env = process.env;
const config = {
  host: env.HOST ?? "127.0.0.1",
  port: Number(env.PORT ?? 8787),
  // Comma-separated; the same URL twice opens two connections, which covers each other's drops.
  upstreamWs: (env.UPSTREAM_WS ?? `${PUBLIC_RPC_WS},${PUBLIC_RPC_WS}`)
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean),
  upstreamHttp: env.UPSTREAM_HTTP ?? "https://api.mainnet-beta.solana.com",
  allowedOrigins: (env.ALLOWED_ORIGINS ?? "*")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  maxClients: Number(env.MAX_CLIENTS ?? 100),
  maxSubscriptions: Number(env.MAX_SUBSCRIPTIONS_PER_CLIENT ?? 64),
  httpRate: Number(env.HTTP_RATE_PER_SECOND ?? 10),
  serve: values.serve ?? env.SERVE_DIR ?? null,
  // Behind a reverse proxy, rate-limit by the address the proxy reports (see clientAddress).
  trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
};

const hub = new Hub(config.upstreamWs, { maxSubscriptionsPerClient: config.maxSubscriptions, maxBufferedBytes: 8 * 1024 * 1024 });
const limiter = new RateLimiter(config.httpRate, config.httpRate * 3);
const startedAt = Date.now();

function originAllowed(origin: string | undefined): boolean {
  return origin === undefined || config.allowedOrigins.includes("*") || config.allowedOrigins.includes(origin);
}

function corsHeaders(origin: string | undefined): Record<string, string> {
  if (!origin || !originAllowed(origin)) return {};
  return {
    "access-control-allow-origin": config.allowedOrigins.includes("*") ? "*" : origin,
    "access-control-allow-methods": "POST, GET, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://relay");
  const origin = request.headers.origin;
  const cors = corsHeaders(origin);
  const handle = async () => {
    if (url.pathname === "/healthz") {
      return json(
        response,
        200,
        {
          ok: hub.live,
          upstreams: hub.upstreams.map((upstream) => {
            const s = upstream.status();
            return { host: hostOf(upstream.url), state: s.state, reconnects: s.reconnects, gaps: s.gaps, lastMessageAt: s.lastMessageAt };
          }),
          clients: hub.clientCount,
          topics: hub.topicCount,
          stats: hub.stats,
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        },
        cors,
      );
    }
    if (url.pathname === "/rpc") {
      if (request.method === "OPTIONS") {
        response.writeHead(204, cors);
        return response.end();
      }
      if (request.method !== "POST") return json(response, 405, { error: "POST JSON-RPC here, or open a websocket" }, cors);
      if (!originAllowed(origin)) return json(response, 403, { error: "origin not allowed" });
      if (!limiter.take(clientAddress(request, config.trustProxy))) return json(response, 429, { error: "rate limited" }, { ...cors, "retry-after": "1" });
      return proxyRpc(config.upstreamHttp, request, response, cors);
    }
    if (config.serve && (request.method === "GET" || request.method === "HEAD") && (await serveStatic(config.serve, request, response))) return;
    json(response, 404, { error: "not found" });
  };
  handle().catch((error: unknown) => {
    console.error("request failed:", error);
    if (!response.headersSent) json(response, 500, { error: "internal error" });
    else response.destroy();
  });
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on("upgrade", (request, socket, head) => {
  const path = new URL(request.url ?? "/", "http://relay").pathname;
  if (path !== "/rpc" || !originAllowed(request.headers.origin) || hub.clientCount >= config.maxClients) {
    socket.write(`HTTP/1.1 ${path !== "/rpc" ? "404 Not Found" : hub.clientCount >= config.maxClients ? "503 Service Unavailable" : "403 Forbidden"}\r\n\r\n`);
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(request, socket, head, (ws) => hub.attach(ws));
});

hub.start();
server.listen(config.port, config.host, () => {
  console.info(`relay listening on http://${config.host}:${config.port} (websocket and JSON-RPC at /rpc, health at /healthz)`);
  const hosts = config.upstreamWs.map(hostOf).join(", ");
  console.info(`upstream ${hosts}${config.serve ? `, serving ${config.serve}` : ""}`);
});

let lastForwarded = 0;
setInterval(() => {
  const upstreams = hub.upstreams.map((upstream) => {
    const s = upstream.status();
    return `${s.state} (reconnects ${s.reconnects}, gaps ${s.gaps})`;
  });
  const rate = (hub.stats.forwarded - lastForwarded) / 60;
  lastForwarded = hub.stats.forwarded;
  console.info(
    `clients ${hub.clientCount}  topics ${hub.topicCount}  upstreams ${upstreams.join(", ")}  forwarded ${rate.toFixed(1)}/s  ` +
      `duplicates ${hub.stats.duplicates}  failed tx dropped ${hub.stats.droppedFailed}  slow-client drops ${hub.stats.droppedSlowClient}`,
  );
}, 60_000).unref();

function shutdown() {
  hub.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3_000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
