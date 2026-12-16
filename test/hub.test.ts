import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { WebSocketServer } from "ws";
import { Hub } from "../server/hub.ts";
import { PUMP_PROGRAM } from "../src/core/protocol/programs.ts";
import { MINT, createLine } from "./helpers.ts";

const T0 = Date.UTC(2026, 11, 16, 3, 0, 0);

/** A stand-in Solana node: acknowledges logsSubscribe and lets the test push notifications per connection. */
class FakeNode {
  readonly server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  readonly connections: { ws: WebSocket; subscription: number | null }[] = [];
  private nextSubscription = 100;

  constructor() {
    this.server.on("connection", (ws) => {
      const connection = { ws, subscription: null as number | null };
      this.connections.push(connection);
      ws.on("message", (data) => {
        const request = JSON.parse(String(data)) as { id: number; method: string };
        if (request.method !== "logsSubscribe") return;
        connection.subscription = this.nextSubscription++;
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: connection.subscription }));
      });
    });
  }

  get url(): string {
    return `ws://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  notify(index: number, signature: string, logs: string[], err: unknown = null): void {
    const connection = this.connections[index]!;
    const result = { context: { slot: 400_000_000 }, value: { signature, err, logs } };
    connection.ws.send(JSON.stringify({ jsonrpc: "2.0", method: "logsNotification", params: { result, subscription: connection.subscription } }));
  }

  async close(): Promise<void> {
    for (const { ws } of this.connections) ws.terminate();
    await new Promise((resolve) => this.server.close(resolve));
  }
}

/** The parts of a `ws` socket the hub uses, recording what it sends. */
class FakeClient extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: { id?: number; result?: unknown; method?: string; params?: { result: { value: { signature: string; logs: string[] } } } }[] = [];

  send(text: string): void {
    this.sent.push(JSON.parse(text));
  }

  close(): void {
    this.readyState = 3;
    this.emit("close");
  }

  request(body: object): void {
    this.emit("message", Buffer.from(JSON.stringify(body)));
  }

  get notifications() {
    return this.sent.filter((m) => m.method === "logsNotification").map((m) => m.params!.result.value);
  }
}

async function until(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

let node: FakeNode;
let hub: Hub;

afterEach(async () => {
  hub?.stop();
  await node?.close();
});

async function connectedHub(connections: number): Promise<FakeClient> {
  node = new FakeNode();
  await new Promise((resolve) => node.server.once("listening", resolve));
  hub = new Hub(
    Array.from({ length: connections }, () => node.url),
    { maxSubscriptionsPerClient: 8, maxBufferedBytes: 1 << 20 },
  );
  hub.start();
  const client = new FakeClient();
  hub.attach(client as unknown as WebSocket);
  client.request({ jsonrpc: "2.0", id: 7, method: "logsSubscribe", params: [{ mentions: [PUMP_PROGRAM] }] });
  await until(() => node.connections.length === connections && node.connections.every((c) => c.subscription !== null));
  return client;
}

describe("relay hub", () => {
  it("forwards a transaction once when two upstream connections deliver it", async () => {
    const client = await connectedHub(2);
    expect(client.sent[0]).toMatchObject({ id: 7, result: 1 });
    const event = createLine(T0);
    node.notify(0, "sigA", ["Program log: Instruction: Create", event]);
    node.notify(1, "sigA", ["Program log: Instruction: Create", event]);
    node.notify(1, "sigB", [event]);
    await until(() => client.notifications.length === 2 && hub.stats.duplicates === 1);
    expect(client.notifications.map((n) => n.signature)).toEqual(["sigA", "sigB"]);
    // Only event lines travel to the browser.
    expect(client.notifications[0]!.logs).toEqual([event]);
  });

  it("keeps delivering through the second connection when the first one drops", async () => {
    const client = await connectedHub(2);
    node.connections[0]!.ws.terminate();
    node.notify(1, "sigC", [createLine(T0)]);
    await until(() => client.notifications.length === 1);
    expect(client.notifications[0]!.signature).toBe("sigC");
  });

  it("drops failed transactions and transactions without events", async () => {
    const client = await connectedHub(1);
    node.notify(0, "sigFailed", [createLine(T0)], { InstructionError: [0, { Custom: 6001 }] });
    node.notify(0, "sigQuiet", ["Program log: Instruction: Buy"]);
    node.notify(0, "sigOk", [createLine(T0)]);
    await until(() => client.notifications.length === 1);
    expect(client.notifications[0]!.signature).toBe("sigOk");
    expect(hub.stats.droppedFailed).toBe(1);
  });

  it("refuses anything but a single-address logsSubscribe", async () => {
    const client = await connectedHub(1);
    client.request({ jsonrpc: "2.0", id: 8, method: "getAccountInfo", params: [MINT] });
    client.request({ jsonrpc: "2.0", id: 9, method: "logsSubscribe", params: ["all"] });
    expect(client.sent.slice(-2).map((m) => (m as { error?: { code: number } }).error?.code)).toEqual([-32601, -32602]);
  });
});
