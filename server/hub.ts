import type { WebSocket } from "ws";
import { isAddress } from "../src/core/protocol/base58.ts";
import { RecentSet } from "../src/core/engine/ring.ts";
import { isEventLine } from "../src/core/protocol/events.ts";
import type { LogsValue } from "../src/sources/socket.ts";
import { SolanaSocket } from "../src/sources/socket.ts";

/**
 * The relay speaks the subset of the Solana websocket API the dashboard uses (`logsSubscribe`,
 * `logsUnsubscribe`), so the dashboard cannot tell it from a node. Behind it, the upstream
 * connections serve every client: a filter subscribed by ten browsers is subscribed upstream
 * once per connection. Failed transactions are dropped and only "Program data:" lines are
 * forwarded, which cut the stream from about 440 KB/s to about 50 KB/s in measurements on
 * 15 Dec 2026.
 *
 * With more than one upstream connection every filter is subscribed on each of them and a
 * transaction is forwarded once, from whichever connection delivers it first. A connection that
 * drops loses the notifications it had not sent yet; the other one still has them.
 */

export interface HubLimits {
  maxSubscriptionsPerClient: number;
  /** A client whose send buffer grows past this starts losing messages; repeated loss closes it. */
  maxBufferedBytes: number;
}

interface ClientState {
  ws: WebSocket;
  subscriptions: Map<number, string>;
  nextId: number;
  dropped: number;
}

/** Signatures remembered per topic for de-duplication; minutes of traffic at pump's rate. */
const RECENT_SIGNATURES = 20_000;

export class Hub {
  readonly upstreams: readonly SolanaSocket[];
  private readonly recent = new RecentSet(RECENT_SIGNATURES);
  private readonly topics = new Map<string, Map<ClientState, number>>();
  private readonly upstreamOff = new Map<string, () => void>();
  private readonly clients = new Set<ClientState>();
  readonly stats = { forwarded: 0, duplicates: 0, droppedFailed: 0, droppedSlowClient: 0 };
  private readonly limits: HubLimits;

  constructor(upstreamUrls: readonly string[], limits: HubLimits) {
    if (upstreamUrls.length === 0) throw new Error("The relay needs at least one upstream websocket URL");
    this.upstreams = upstreamUrls.map((url) => new SolanaSocket(url));
    this.limits = limits;
  }

  start(): void {
    for (const upstream of this.upstreams) upstream.start();
  }

  stop(): void {
    for (const client of this.clients) client.ws.close(1001, "relay shutting down");
    for (const upstream of this.upstreams) upstream.stop();
  }

  /** True while at least one upstream connection is open. */
  get live(): boolean {
    return this.upstreams.some((upstream) => upstream.status().state === "open");
  }

  get clientCount(): number {
    return this.clients.size;
  }

  get topicCount(): number {
    return this.topics.size;
  }

  attach(ws: WebSocket): void {
    const client: ClientState = { ws, subscriptions: new Map(), nextId: 1, dropped: 0 };
    this.clients.add(client);
    ws.on("message", (data) => this.onMessage(client, String(data)));
    ws.on("close", () => this.detach(client));
    ws.on("error", () => ws.close());
  }

  private detach(client: ClientState): void {
    const addresses = new Set(client.subscriptions.values());
    client.subscriptions.clear();
    for (const address of addresses) this.leave(client, address);
    this.clients.delete(client);
  }

  private reply(client: ClientState, id: unknown, result: unknown): void {
    client.ws.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
  }

  private fail(client: ClientState, id: unknown, code: number, message: string): void {
    client.ws.send(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }));
  }

  private onMessage(client: ClientState, text: string): void {
    let request: { id?: unknown; method?: unknown; params?: unknown };
    try {
      request = JSON.parse(text);
    } catch {
      return this.fail(client, null, -32700, "Parse error");
    }
    if (typeof request !== "object" || request === null || Array.isArray(request)) {
      return this.fail(client, null, -32600, "Batch requests are not supported");
    }
    const { id, method, params } = request;
    if (method === "logsSubscribe") {
      const filter = Array.isArray(params) ? (params[0] as { mentions?: unknown } | undefined) : undefined;
      const mentions = filter && Array.isArray(filter.mentions) ? filter.mentions : null;
      const address = mentions?.length === 1 && typeof mentions[0] === "string" ? mentions[0] : null;
      if (!address || !isAddress(address)) return this.fail(client, id, -32602, "Expected [{ mentions: [address] }]");
      if (client.subscriptions.size >= this.limits.maxSubscriptionsPerClient) {
        return this.fail(client, id, -32005, `At most ${this.limits.maxSubscriptionsPerClient} subscriptions per connection`);
      }
      const subscription = client.nextId++;
      client.subscriptions.set(subscription, address);
      this.join(client, address, subscription);
      return this.reply(client, id, subscription);
    }
    if (method === "logsUnsubscribe") {
      const subscription = Array.isArray(params) ? Number(params[0]) : Number.NaN;
      const address = client.subscriptions.get(subscription);
      if (address === undefined) return this.reply(client, id, false);
      client.subscriptions.delete(subscription);
      this.leave(client, address);
      return this.reply(client, id, true);
    }
    return this.fail(client, id, -32601, "Only logsSubscribe and logsUnsubscribe are available on this relay");
  }

  private join(client: ClientState, address: string, subscription: number): void {
    let subscribers = this.topics.get(address);
    if (!subscribers) {
      subscribers = new Map();
      this.topics.set(address, subscribers);
      const offs = this.upstreams.map((upstream) => upstream.subscribeLogs(address, (value) => this.publish(address, value)));
      this.upstreamOff.set(address, () => offs.forEach((off) => off()));
    }
    subscribers.set(client, subscription);
  }

  private leave(client: ClientState, address: string): void {
    const subscribers = this.topics.get(address);
    if (!subscribers) return;
    // A client may hold two subscriptions for one address; keep the topic while any remains.
    const remaining = [...client.subscriptions.entries()].find(([, a]) => a === address);
    if (remaining) subscribers.set(client, remaining[0]);
    else subscribers.delete(client);
    if (subscribers.size === 0) {
      this.topics.delete(address);
      this.upstreamOff.get(address)?.();
      this.upstreamOff.delete(address);
    }
  }

  private publish(address: string, value: LogsValue): void {
    if (!this.recent.add(`${address} ${value.signature}`)) {
      this.stats.duplicates++;
      return;
    }
    if (value.err !== null && value.err !== undefined) {
      this.stats.droppedFailed++;
      return;
    }
    const logs = value.logs.filter(isEventLine);
    if (logs.length === 0) return;
    const subscribers = this.topics.get(address);
    if (!subscribers) return;
    const result = JSON.stringify({ context: { slot: value.slot }, value: { signature: value.signature, err: null, logs } });
    for (const [client, subscription] of subscribers) {
      if (client.ws.readyState !== client.ws.OPEN) continue;
      if (client.ws.bufferedAmount > this.limits.maxBufferedBytes) {
        this.stats.droppedSlowClient++;
        if (++client.dropped > 2_000) client.ws.close(1013, "client too slow");
        continue;
      }
      client.dropped = 0;
      client.ws.send(`{"jsonrpc":"2.0","method":"logsNotification","params":{"result":${result},"subscription":${subscription}}}`);
      this.stats.forwarded++;
    }
  }
}
