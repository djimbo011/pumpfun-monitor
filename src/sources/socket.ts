/**
 * A Solana RPC websocket limited to `logsSubscribe`, with the behaviour a long-running monitor
 * needs: it reconnects with backoff, resubscribes everything after a reconnect, treats a silent
 * connection as dead, and counts the slots it missed while it was down.
 *
 * Measured on 15 Dec 2026: the public endpoint closes busy log streams after 28 to 70 seconds
 * (close code 1006), so reconnecting is the normal case, not an edge case.
 */

export interface LogsValue {
  signature: string;
  err: unknown;
  logs: string[];
  slot: number;
}

export interface SocketStatus {
  state: "connecting" | "open" | "closed";
  /** Successful connections after the first one. */
  reconnects: number;
  gaps: number;
  missedSlots: number;
  lastMessageAt: number | null;
  lastSlot: number | null;
  error: string | null;
  subscriptions: number;
}

type Listener = (value: LogsValue) => void;

interface Subscription {
  listener: Listener;
  requestId: number | null;
  serverId: number | null;
}

export interface SocketOptions {
  /** Close and reconnect when nothing arrives for this long. */
  idleMs?: number;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  commitment?: "processed" | "confirmed" | "finalized";
  now?: () => number;
}

export class SolanaSocket {
  private ws: WebSocket | null = null;
  private readonly subs = new Map<string, Subscription>();
  private readonly byRequest = new Map<number, string>();
  private readonly byServerId = new Map<number, string>();
  private nextId = 1;
  private stopped = true;
  private backoff: number;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private openedAt = 0;
  private connections = 0;
  private slotBeforeDrop: number | null = null;
  private readonly state: SocketStatus = {
    state: "closed",
    reconnects: 0,
    gaps: 0,
    missedSlots: 0,
    lastMessageAt: null,
    lastSlot: null,
    error: null,
    subscriptions: 0,
  };
  readonly url: string;
  private readonly idleMs: number;
  private readonly minBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly commitment: string;
  private readonly now: () => number;

  constructor(url: string, options: SocketOptions = {}) {
    this.url = url;
    this.idleMs = options.idleMs ?? 30_000;
    this.minBackoffMs = options.minBackoffMs ?? 500;
    this.maxBackoffMs = options.maxBackoffMs ?? 15_000;
    this.commitment = options.commitment ?? "confirmed";
    this.now = options.now ?? Date.now;
    this.backoff = this.minBackoffMs;
  }

  status(): SocketStatus {
    return { ...this.state, subscriptions: this.subs.size };
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
    this.idleTimer = setInterval(() => this.checkIdle(), 5_000);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.reconnectTimer = null;
    this.idleTimer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.state.state = "closed";
  }

  /** Streams logs of transactions that mention `address`. Returns the unsubscribe function. */
  subscribeLogs(address: string, listener: Listener): () => void {
    const existing = this.subs.get(address);
    if (existing) {
      existing.listener = listener;
    } else {
      const sub: Subscription = { listener, requestId: null, serverId: null };
      this.subs.set(address, sub);
      if (this.ws?.readyState === WebSocket.OPEN) this.sendSubscribe(address, sub);
    }
    return () => this.unsubscribe(address);
  }

  has(address: string): boolean {
    return this.subs.has(address);
  }

  addresses(): string[] {
    return [...this.subs.keys()];
  }

  private unsubscribe(address: string): void {
    const sub = this.subs.get(address);
    if (!sub) return;
    this.subs.delete(address);
    if (sub.requestId !== null) this.byRequest.delete(sub.requestId);
    if (sub.serverId !== null) {
      this.byServerId.delete(sub.serverId);
      this.send({ jsonrpc: "2.0", id: this.nextId++, method: "logsUnsubscribe", params: [sub.serverId] });
    }
  }

  private send(message: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private sendSubscribe(address: string, sub: Subscription): void {
    const id = this.nextId++;
    sub.requestId = id;
    sub.serverId = null;
    this.byRequest.set(id, address);
    this.send({ jsonrpc: "2.0", id, method: "logsSubscribe", params: [{ mentions: [address] }, { commitment: this.commitment }] });
  }

  private connect(): void {
    if (this.stopped) return;
    this.state.state = "connecting";
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch (error) {
      this.state.error = error instanceof Error ? error.message : String(error);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.state.state = "open";
      this.state.error = null;
      this.openedAt = this.now();
      this.state.lastMessageAt = this.openedAt;
      if (this.connections++ > 0) this.state.reconnects++;
      this.byRequest.clear();
      this.byServerId.clear();
      for (const [address, sub] of this.subs) this.sendSubscribe(address, sub);
    };
    ws.onmessage = (event) => {
      if (this.ws === ws) this.onMessage(String(event.data));
    };
    ws.onerror = () => {
      if (this.ws === ws) this.state.error = "connection error";
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.state.state = "closed";
      if (event.code !== 1000 && !this.state.error) this.state.error = `closed (${event.code})`;
      this.slotBeforeDrop = this.state.lastSlot;
      // A connection that stayed up for a while earns a fresh, short backoff.
      if (this.now() - this.openedAt > 30_000) this.backoff = this.minBackoffMs;
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const jitter = this.backoff * (0.8 + Math.random() * 0.4);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, jitter);
    this.backoff = Math.min(this.maxBackoffMs, this.backoff * 2);
  }

  private checkIdle(): void {
    const last = this.state.lastMessageAt;
    if (this.ws?.readyState === WebSocket.OPEN && this.subs.size > 0 && last !== null && this.now() - last > this.idleMs) {
      this.state.error = "no data, reconnecting";
      this.ws.close();
    }
  }

  private onMessage(text: string): void {
    this.state.lastMessageAt = this.now();
    let message: {
      id?: number;
      result?: unknown;
      error?: { message?: string };
      method?: string;
      params?: { subscription?: number; result?: { context?: { slot?: number }; value?: { signature?: string; err?: unknown; logs?: string[] } } };
    };
    try {
      message = JSON.parse(text);
    } catch {
      // A frame that is not JSON belongs to no request or subscription; skip it.
      return;
    }
    if (message.method === "logsNotification") {
      const address = this.byServerId.get(message.params?.subscription ?? -1);
      const value = message.params?.result?.value;
      const slot = message.params?.result?.context?.slot ?? 0;
      if (!address || !value?.signature) return;
      this.noteSlot(slot);
      this.subs.get(address)?.listener({ signature: value.signature, err: value.err ?? null, logs: value.logs ?? [], slot });
      return;
    }
    if (message.id === undefined) return;
    const address = this.byRequest.get(message.id);
    if (address === undefined) return;
    this.byRequest.delete(message.id);
    const sub = this.subs.get(address);
    if (!sub) return;
    if (typeof message.result === "number") {
      sub.serverId = message.result;
      this.byServerId.set(message.result, address);
    } else if (message.error) {
      this.state.error = message.error.message ?? "subscription refused";
    }
  }

  private noteSlot(slot: number): void {
    if (this.slotBeforeDrop !== null && slot > 0) {
      const missed = slot - this.slotBeforeDrop - 1;
      if (missed > 0) {
        this.state.gaps++;
        this.state.missedSlots += missed;
      }
      this.slotBeforeDrop = null;
    }
    if (slot > (this.state.lastSlot ?? 0)) this.state.lastSlot = slot;
  }
}
