import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".map": "application/json",
  ".gz": "application/gzip",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

/** Serves a built dashboard. Hashed files under assets/ are cached for a year, everything else revalidates. */
export async function serveStatic(root: string, request: IncomingMessage, response: ServerResponse): Promise<boolean> {
  const base = resolve(root);
  let path: string;
  try {
    path = decodeURIComponent(new URL(request.url ?? "/", "http://relay").pathname);
  } catch {
    return false;
  }
  let file = resolve(join(base, normalize(path)));
  if (file !== base && !file.startsWith(base + sep)) return false;
  let info = await stat(file).catch(() => null);
  if (info?.isDirectory()) {
    file = join(file, "index.html");
    info = await stat(file).catch(() => null);
  }
  if (!info?.isFile()) {
    // Unknown paths without an extension are client routes: answer with the app shell.
    if (extname(path)) return false;
    file = join(base, "index.html");
    info = await stat(file).catch(() => null);
    if (!info?.isFile()) return false;
  }
  response.writeHead(200, {
    "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
    "content-length": info.size,
    "cache-control": file.includes(`${sep}assets${sep}`) ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
  });
  createReadStream(file).pipe(response);
  return true;
}

/**
 * The address rate limits apply to. Behind a reverse proxy every request arrives from the proxy, so
 * with trustProxy set the client is the last X-Forwarded-For entry, the one the proxy appended.
 * Entries before it come from the client and could say anything.
 */
export function clientAddress(request: IncomingMessage, trustProxy: boolean): string {
  const header = trustProxy ? request.headers["x-forwarded-for"] : undefined;
  const forwarded = (Array.isArray(header) ? header.join(",") : header)?.split(",").at(-1)?.trim();
  return forwarded || request.socket.remoteAddress || "unknown";
}

/** Token bucket per client IP for the HTTP RPC proxy. */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly perSecond: number;
  private readonly burst: number;

  constructor(perSecond: number, burst: number) {
    this.perSecond = perSecond;
    this.burst = burst;
  }

  take(key: string, now = Date.now()): boolean {
    const bucket = this.buckets.get(key) ?? { tokens: this.burst, at: now };
    bucket.tokens = Math.min(this.burst, bucket.tokens + ((now - bucket.at) / 1000) * this.perSecond);
    bucket.at = now;
    this.buckets.set(key, bucket);
    if (this.buckets.size > 10_000) {
      for (const [k, b] of this.buckets) if (now - b.at > 60_000) this.buckets.delete(k);
    }
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }
}

/** Read-only methods the dashboard needs; anything else is refused before it reaches the upstream. */
export const ALLOWED_METHODS = new Set(["getMultipleAccounts", "getAccountInfo", "getHealth", "getSlot"]);

async function readBody(request: IncomingMessage, limit: number): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > limit) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function json(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text), ...headers });
  response.end(text);
}

export async function proxyRpc(upstream: string, request: IncomingMessage, response: ServerResponse, cors: Record<string, string>): Promise<void> {
  const text = await readBody(request, 64 * 1024);
  if (text === null) return json(response, 413, { error: "body too large" }, cors);
  let body: { id?: unknown; method?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return json(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, cors);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body) || typeof body.method !== "string" || !ALLOWED_METHODS.has(body.method)) {
    return json(response, 403, { jsonrpc: "2.0", id: null, error: { code: -32601, message: `Allowed methods: ${[...ALLOWED_METHODS].join(", ")}` } }, cors);
  }
  try {
    const upstreamResponse = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: text,
      signal: AbortSignal.timeout(20_000),
    });
    const payload = await upstreamResponse.text();
    response.writeHead(upstreamResponse.status, { "content-type": "application/json", ...cors });
    response.end(payload);
  } catch (error) {
    json(
      response,
      502,
      { jsonrpc: "2.0", id: body.id ?? null, error: { code: -32000, message: `upstream: ${error instanceof Error ? error.message : "failed"}` } },
      cors,
    );
  }
}

export { json };
