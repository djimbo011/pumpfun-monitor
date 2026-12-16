import { decodeBase64 } from "../core/protocol/base64.ts";

/**
 * JSON-RPC over HTTP with a small queue. Public endpoints allow about 100 requests per 10 seconds
 * per IP and answer 429 beyond that, so calls are spaced, run two at a time, and retried with
 * backoff on 429 and 5xx.
 */
export class RpcClient {
  private queue: (() => void)[] = [];
  private running = 0;
  private lastStart = 0;
  private nextId = 1;
  private readonly url: string;
  private readonly maxConcurrent: number;
  private readonly minIntervalMs: number;

  constructor(url: string, options: { maxConcurrent?: number; minIntervalMs?: number } = {}) {
    this.url = url;
    this.maxConcurrent = options.maxConcurrent ?? 2;
    this.minIntervalMs = options.minIntervalMs ?? 150;
  }

  private async slot<T>(task: () => Promise<T>): Promise<T> {
    await new Promise<void>((resolve) => {
      this.queue.push(resolve);
      this.pump();
    });
    try {
      return await task();
    } finally {
      this.running--;
      this.pump();
    }
  }

  private pump(): void {
    if (this.running >= this.maxConcurrent || this.queue.length === 0) return;
    const wait = this.lastStart + this.minIntervalMs - Date.now();
    if (wait > 0) {
      setTimeout(() => this.pump(), wait);
      return;
    }
    this.running++;
    this.lastStart = Date.now();
    this.queue.shift()!();
    this.pump();
  }

  async call<T>(method: string, params: unknown[]): Promise<T> {
    return this.slot(async () => {
      let delay = 500;
      for (let attempt = 0; ; attempt++) {
        const response = await fetch(this.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
          signal: AbortSignal.timeout(15_000),
        });
        if ((response.status === 429 || response.status >= 500) && attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay *= 2;
          continue;
        }
        if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
        const body = (await response.json()) as { result?: T; error?: { message?: string } };
        if (body.error) throw new Error(`${method}: ${body.error.message ?? "RPC error"}`);
        return body.result as T;
      }
    });
  }

  /** Raw account data for up to any number of addresses (batched by 100); null for missing accounts. */
  async getAccounts(addresses: readonly string[]): Promise<(Uint8Array | null)[]> {
    const out: (Uint8Array | null)[] = [];
    for (let i = 0; i < addresses.length; i += 100) {
      const chunk = addresses.slice(i, i + 100);
      const result = await this.call<{ value: ({ data: [string, string] } | null)[] }>("getMultipleAccounts", [
        chunk,
        { encoding: "base64", commitment: "confirmed" },
      ]);
      for (const account of result.value) out.push(account ? decodeBase64(account.data[0]) : null);
    }
    return out;
  }

  async getParsedAccount(address: string): Promise<{ data: unknown } | null> {
    const result = await this.call<{ value: { data: unknown } | null }>("getAccountInfo", [address, { encoding: "jsonParsed", commitment: "confirmed" }]);
    return result.value;
  }
}
