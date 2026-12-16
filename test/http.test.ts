import type { IncomingMessage, Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RateLimiter, clientAddress, proxyRpc, serveStatic } from "../server/http.ts";

const SITE = fileURLToPath(new URL("./fixtures/site", import.meta.url));

function listen(server: Server): Promise<string> {
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
}

function close(server: Server): Promise<void> {
  return new Promise((done) => server.close(() => done()));
}

function requestFrom(remoteAddress: string, headers: Record<string, string> = {}): IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as IncomingMessage;
}

describe("clientAddress", () => {
  it("uses the socket peer unless the proxy is trusted", () => {
    expect(clientAddress(requestFrom("10.0.0.5", { "x-forwarded-for": "203.0.113.9" }), false)).toBe("10.0.0.5");
  });

  it("takes the entry the proxy appended, not the ones the client sent", () => {
    const request = requestFrom("10.0.0.5", { "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.9" });
    expect(clientAddress(request, true)).toBe("203.0.113.9");
  });

  it("falls back to the socket peer when a trusted proxy sends no header", () => {
    expect(clientAddress(requestFrom("10.0.0.5"), true)).toBe("10.0.0.5");
  });
});

describe("RateLimiter", () => {
  it("allows a burst, then refills at the per-second rate", () => {
    const limiter = new RateLimiter(10, 30);
    const t0 = 1_000_000;
    for (let i = 0; i < 30; i++) expect(limiter.take("a", t0)).toBe(true);
    expect(limiter.take("a", t0)).toBe(false);
    expect(limiter.take("b", t0)).toBe(true);
    expect(limiter.take("a", t0 + 100)).toBe(true);
    expect(limiter.take("a", t0 + 100)).toBe(false);
  });
});

describe("serveStatic", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      serveStatic(SITE, request, response).then((served) => {
        if (served) return;
        response.writeHead(404);
        response.end();
      });
    });
    base = await listen(server);
  });

  afterAll(() => close(server));

  it("caches hashed assets for a year and revalidates the shell", async () => {
    const asset = await fetch(`${base}/assets/app-3f9c.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect(asset.headers.get("content-type")).toContain("text/javascript");
    const shell = await fetch(`${base}/`);
    expect(shell.headers.get("cache-control")).toBe("no-cache");
    expect(await shell.text()).toContain("<title>shell</title>");
  });

  it("answers client routes with the shell and missing files with nothing", async () => {
    expect(await (await fetch(`${base}/coin/7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU`)).text()).toContain("shell");
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
  });

  it("stays inside its directory", async () => {
    expect((await fetch(`${base}/..%2f..%2f..%2fpackage.json`)).status).toBe(404);
    expect((await fetch(`${base}/%E0%A4%A`)).status).toBe(404);
  });
});

describe("proxyRpc", () => {
  const received: string[] = [];
  let upstream: Server;
  let proxy: Server;
  let base: string;

  beforeAll(async () => {
    upstream = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      received.push(body);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 412_345_678 }));
    });
    const upstreamUrl = await listen(upstream);
    proxy = createServer((request, response) => void proxyRpc(upstreamUrl, request, response, {}));
    base = await listen(proxy);
  });

  afterAll(async () => {
    await close(proxy);
    await close(upstream);
  });

  const post = (body: string) => fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body });

  it("forwards the read-only methods the dashboard uses", async () => {
    const response = await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ result: 412_345_678 });
    expect(received.at(-1)).toContain("getSlot");
  });

  it("refuses everything else before it reaches the upstream", async () => {
    const before = received.length;
    const send = await post(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "sendTransaction", params: ["AQ=="] }));
    expect(send.status).toBe(403);
    expect(await send.json()).toMatchObject({ error: { code: -32601 } });
    expect((await post(JSON.stringify([{ jsonrpc: "2.0", id: 3, method: "getSlot" }]))).status).toBe(403);
    expect((await post("{not json")).status).toBe(400);
    expect((await post(JSON.stringify({ method: "getSlot", pad: "x".repeat(70_000) }))).status).toBe(413);
    expect(received.length).toBe(before);
  });
});
