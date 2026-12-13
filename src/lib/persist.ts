/**
 * The one place ShikshaFlow writes to localStorage.
 *
 * A failed write used to return `false` to callers that ignored it, so a full phone kept saying
 * "Saved" while nothing was stored (SF-16). Every write now goes through `writeJson`, and every
 * failure is reported to whoever subscribed (the store shows a warning that stays until a write
 * succeeds again and offers a backup download).
 */

export type WriteFailure = { key: string; reason: 'full' | 'blocked' };

const failureListeners = new Set<(f: WriteFailure) => void>();
const successListeners = new Set<(key: string) => void>();

export interface StorageChange {
  key: string;
  before: string | null;
  after: string | null;
}

export type BatchResult = { kind: 'saved' } | { kind: 'conflict' | 'failed' | 'partial'; key: string };

/** A confirmed group may span several existing storage keys. Publish success to sync only
 * after all writes finish. On failure, restore only values still owned by this operation. */
export function writeBatch(changes: StorageChange[]): BatchResult {
  const written: StorageChange[] = [];
  let key = '';
  let failure: BatchResult;
  try {
    const store = window.localStorage;
    for (const c of changes) {
      key = c.key;
      if (store.getItem(key) !== c.before) return { kind: 'conflict', key };
    }
    for (const c of changes) {
      key = c.key;
      if (store.getItem(key) !== c.before) break;
      if (c.before !== c.after) {
        if (c.after === null) store.removeItem(key);
        else store.setItem(key, c.after);
        written.push(c);
      }
      key = '';
    }
    if (!key) failure = { kind: 'saved' };
    else failure = { kind: 'conflict', key };
  } catch (err) {
    failureListeners.forEach((l) => l({ key, reason: isQuotaError(err) ? 'full' : 'blocked' }));
    failure = { kind: 'failed', key };
  }
  if (failure.kind === 'saved') {
    for (const c of written) successListeners.forEach((l) => l(c.key));
    return failure;
  }
  for (const c of written.reverse()) {
    try {
      const store = window.localStorage;
      if (store.getItem(c.key) !== c.after) {
        failure = { kind: 'partial', key: c.key };
      } else if (c.before === null) store.removeItem(c.key);
      else store.setItem(c.key, c.before);
    } catch {
      failure = { kind: 'partial', key: c.key };
    }
  }
  return failure;
}

export function onWriteFailure(cb: (f: WriteFailure) => void): () => void {
  failureListeners.add(cb);
  return () => failureListeners.delete(cb);
}

export function onWriteSuccess(cb: (key: string) => void): () => void {
  successListeners.add(cb);
  return () => successListeners.delete(cb);
}

export function isQuotaError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014)
  );
}

/** Stores `raw` under `key`. Returns false (and tells the listeners) when it could not be stored. */
export function writeRaw(key: string, raw: string): boolean {
  try {
    window.localStorage.setItem(key, raw);
  } catch (err) {
    const failure: WriteFailure = { key, reason: isQuotaError(err) ? 'full' : 'blocked' };
    failureListeners.forEach((l) => l(failure));
    return false;
  }
  successListeners.forEach((l) => l(key));
  return true;
}

export function writeJson(key: string, value: unknown): boolean {
  let raw: string;
  try {
    raw = JSON.stringify(value);
  } catch {
    return false;
  }
  return writeRaw(key, raw);
}

export function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

/** Ask the browser not to evict ShikshaFlow's data under storage pressure (best effort). */
export function requestPersistentStorage(): void {
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    /* not supported */
  }
}
