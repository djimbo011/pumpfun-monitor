/** Fixed-capacity list that keeps the newest items first. */
export class Ring<T> {
  private items: T[] = [];
  private readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
  }

  push(item: T): void {
    this.items.unshift(item);
    if (this.items.length > this.capacity) this.items.length = this.capacity;
  }

  /** Newest first. */
  get values(): readonly T[] {
    return this.items;
  }

  filter(keep: (item: T) => boolean): void {
    this.items = this.items.filter(keep);
  }

  clear(): void {
    this.items = [];
  }
}

/** Remembers the last `capacity` keys, for de-duplicating transactions seen by two subscriptions. */
export class RecentSet {
  private readonly keys = new Set<string>();
  private readonly order: string[] = [];
  private head = 0;
  private readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
  }

  /** Adds the key and returns false when it was already there. */
  add(key: string): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    this.order.push(key);
    if (this.order.length - this.head > this.capacity) {
      this.keys.delete(this.order[this.head]!);
      this.head++;
      if (this.head > this.capacity) {
        this.order.splice(0, this.head);
        this.head = 0;
      }
    }
    return true;
  }

  clear(): void {
    this.keys.clear();
    this.order.length = 0;
    this.head = 0;
  }
}
