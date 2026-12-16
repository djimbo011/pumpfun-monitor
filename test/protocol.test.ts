import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeBase58, encodeBase58, isAddress } from "../src/core/protocol/base58.ts";
import { decodeBase64 } from "../src/core/protocol/base64.ts";
import { TRADE, decodeEvent, decodeLogs } from "../src/core/protocol/events.ts";
import { bondingCurveAddress, canonicalPoolAddress } from "../src/core/protocol/pda.ts";

interface Fixture {
  name: string;
  signature: string;
  data: string;
  expected: Record<string, unknown>;
}

// Real "Program data:" lines captured from mainnet on 15 Dec 2026. `expected` was produced by a
// separate IDL-driven decoder (Python), so these tests compare two independent implementations.
const fixtures = JSON.parse(readFileSync(new URL("./fixtures/events.json", import.meta.url), "utf8")) as Fixture[];

function bytesOf(fixture: Fixture): Uint8Array {
  const bytes = decodeBase64(fixture.data);
  if (!bytes) throw new Error(`bad base64 in ${fixture.name}`);
  return bytes;
}

describe("event decoder", () => {
  it.each(fixtures.map((f) => [f.name, f] as const))("decodes %s like the reference decoder", (_name, fixture) => {
    const event = decodeEvent(bytesOf(fixture)) as Record<string, unknown> | null;
    expect(event).not.toBeNull();
    let compared = 0;
    for (const [key, value] of Object.entries(event!)) {
      expect(fixture.expected).toHaveProperty(key);
      expect(value, key).toEqual(fixture.expected[key]);
      compared++;
    }
    expect(compared).toBeGreaterThan(5);
  });

  it("reads negative virtual quote reserves exactly", () => {
    const fixture = fixtures.find((f) => f.name === "pool-buy-negative-vq")!;
    const event = decodeEvent(bytesOf(fixture));
    expect(event?.kind).toBe("poolBuy");
    expect(event && "virtualQuoteReserves" in event && event.virtualQuoteReserves).toBeLessThan(0);
    expect(event && "virtualQuoteReserves" in event && event.virtualQuoteReserves).toBe(fixture.expected.virtualQuoteReserves);
  });

  it("keeps the required fields of an event cut short by an older program", () => {
    const fixture = fixtures.find((f) => f.name === "trade-sol-buy")!;
    const requiredBytes = 8 + 32 + 8 + 8 + 1 + 32 + 8 + 8 * 4;
    const event = decodeEvent(bytesOf(fixture).subarray(0, requiredBytes + 10));
    expect(event?.kind).toBe("trade");
    expect(event && "realTokenReserves" in event && event.realTokenReserves).toBe(fixture.expected.realTokenReserves);
    expect(event && "quoteMint" in event ? event.quoteMint : undefined).toBeUndefined();
    expect(TRADE.required).toHaveLength(10);
  });

  it("rejects events shorter than their required fields", () => {
    const fixture = fixtures.find((f) => f.name === "trade-sol-buy")!;
    expect(decodeEvent(bytesOf(fixture).subarray(0, 60))).toBeNull();
  });

  it("ignores bytes appended after the last known field", () => {
    const fixture = fixtures.find((f) => f.name === "pool-sell")!;
    const longer = new Uint8Array(bytesOf(fixture).length + 16);
    longer.set(bytesOf(fixture));
    expect(decodeEvent(longer)).toEqual(decodeEvent(bytesOf(fixture)));
  });

  it("returns null for unknown discriminators", () => {
    expect(decodeEvent(new Uint8Array(64))).toBeNull();
    expect(decodeEvent(new Uint8Array(4))).toBeNull();
  });

  it("decodes only Program data lines from a transaction's logs", () => {
    const create = fixtures.find((f) => f.name === "create-sol")!;
    const trade = fixtures.find((f) => f.name === "trade-sol-buy")!;
    const events = decodeLogs([
      "Program 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P invoke [1]",
      "Program log: Instruction: Create",
      `Program data: ${create.data}`,
      "Program data: not base64!",
      `Program data: ${trade.data}`,
      "Program 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P success",
    ]);
    expect(events.map((e) => e.kind)).toEqual(["create", "trade"]);
  });
});

describe("encodings", () => {
  it("round-trips base58 addresses, including leading zero bytes", () => {
    for (const address of ["6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", "11111111111111111111111111111111", "So11111111111111111111111111111111111111112"]) {
      expect(encodeBase58(decodeBase58(address))).toBe(address);
    }
    expect(decodeBase58("11111111111111111111111111111111")).toEqual(new Uint8Array(32));
    expect(() => decodeBase58("0OIl")).toThrow();
  });

  it("recognises 32-byte addresses only", () => {
    expect(isAddress("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA")).toBe(true);
    expect(isAddress("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXE")).toBe(false);
    expect(isAddress("not an address")).toBe(false);
  });

  it("decodes base64 like Node's Buffer", () => {
    for (const fixture of fixtures) {
      expect(decodeBase64(fixture.data)).toEqual(new Uint8Array(Buffer.from(fixture.data, "base64")));
    }
    expect(decodeBase64("a$b=")).toBeNull();
  });
});

describe("program addresses", () => {
  // From the CompletePumpAmmMigrationEvent of 3zR3…pump, migrated on 15 Dec 2026.
  const migration = fixtures.find((f) => f.name === "migration")!.expected;

  it("derives the bonding curve PDA", () => {
    expect(bondingCurveAddress(migration.mint as string)).toBe(migration.bondingCurve);
  });

  it("derives the canonical PumpSwap pool PDA", () => {
    expect(canonicalPoolAddress(migration.mint as string)).toBe(migration.pool);
  });
});
