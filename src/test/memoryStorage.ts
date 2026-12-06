/** Minimal in-memory localStorage + window for storage tests (vitest runs in Node). */
export class MemoryStorage {
  private map = new Map<string, string>();
  /** Bytes allowed in total (key + value lengths); Infinity = unlimited. */
  quota = Infinity;
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    let used = 0;
    for (const [kk, vv] of this.map) if (kk !== k) used += kk.length + vv.length;
    if (used + k.length + v.length > this.quota) {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}

export function installMemoryStorage(): MemoryStorage {
  const storage = new MemoryStorage();
  const proxy = new Proxy(storage, {
    ownKeys: (t) => [...(t as unknown as { map: Map<string, string> }).map.keys()],
    getOwnPropertyDescriptor: (t, k) =>
      typeof k === 'string' && (t as unknown as { map: Map<string, string> }).map.has(k)
        ? { enumerable: true, configurable: true, value: t.getItem(k) }
        : undefined,
  });
  const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  g.window = {
    localStorage: proxy,
    addEventListener: (t: string, f: (e: unknown) => void) => (listeners[t] ??= []).push(f),
    removeEventListener: () => undefined,
    setTimeout,
    clearTimeout,
  };
  g.localStorage = proxy;
  return storage;
}
