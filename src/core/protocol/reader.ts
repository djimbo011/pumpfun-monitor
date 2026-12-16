import { encodeBase58 } from "./base58.ts";

const TWO_32 = 4_294_967_296;
const UTF8 = new TextDecoder();

/**
 * Little-endian Borsh reader. Integers wider than 53 bits are returned as JS numbers:
 * reserves and amounts in pump events stay far below 2^53, and the few counters that
 * could exceed it are only displayed, never compared for equality.
 */
export class ByteReader {
  offset: number;
  private readonly bytes: Uint8Array;
  private readonly view: DataView;

  constructor(bytes: Uint8Array, offset = 0) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = offset;
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  private take(size: number): number {
    if (this.offset + size > this.bytes.length) throw new RangeError("event ended early");
    const at = this.offset;
    this.offset += size;
    return at;
  }

  u8(): number {
    return this.view.getUint8(this.take(1));
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  u16(): number {
    return this.view.getUint16(this.take(2), true);
  }

  u32(): number {
    return this.view.getUint32(this.take(4), true);
  }

  u64(): number {
    const at = this.take(8);
    return this.view.getUint32(at, true) + this.view.getUint32(at + 4, true) * TWO_32;
  }

  i64(): number {
    const at = this.take(8);
    return this.view.getUint32(at, true) + this.view.getInt32(at + 4, true) * TWO_32;
  }

  /** Signed 128-bit, via BigInt so small negative values (common here) come out exact. */
  i128(): number {
    const at = this.take(16);
    const value = (this.view.getBigInt64(at + 8, true) << 64n) | this.view.getBigUint64(at, true);
    return Number(value);
  }

  pubkey(): string {
    const at = this.take(32);
    return encodeBase58(this.bytes.subarray(at, at + 32));
  }

  string(): string {
    const length = this.u32();
    const at = this.take(length);
    return UTF8.decode(this.bytes.subarray(at, at + length));
  }

  /** Skips a vec of fixed-size items and returns its length. */
  skipVec(itemSize: number): number {
    const length = this.u32();
    this.take(length * itemSize);
    return length;
  }
}
