import { createHash } from 'node:crypto';
import type { AuditRow } from './types.js';

/**
 * Hash chain for the activity log. Each row's hash covers the previous row's hash and every field
 * of the row, so editing, inserting or deleting any stored row breaks every hash after it. Anyone
 * holding a copy can re-check the chain with verifyChain().
 */

export const GENESIS = '0'.repeat(64);

type Hashable = Omit<AuditRow, 'hash'>;

function canonical(r: Hashable): string {
  return JSON.stringify([
    r.seq,
    r.id,
    r.at,
    r.action,
    r.summary,
    r.classLabel,
    r.details,
    r.claimedActor ?? '',
    r.actor,
    r.role,
    r.source,
    r.prevHash,
  ]);
}

export function rowHash(r: Hashable): string {
  return createHash('sha256').update(r.prevHash).update(canonical(r)).digest('hex');
}

export interface ChainCheck {
  ok: boolean;
  count: number;
  /** seq of the first row that does not match, when broken. */
  brokenAt?: number;
  reason?: string;
}

export function verifyChain(rows: AuditRow[]): ChainCheck {
  let prev = GENESIS;
  let lastSeq = 0;
  for (const r of rows) {
    if (r.seq !== lastSeq + 1) return { ok: false, count: rows.length, brokenAt: r.seq, reason: `row ${lastSeq + 1} is missing` };
    if (r.prevHash !== prev) return { ok: false, count: rows.length, brokenAt: r.seq, reason: 'link to the previous row does not match' };
    if (rowHash(r) !== r.hash) return { ok: false, count: rows.length, brokenAt: r.seq, reason: 'row content was changed after it was written' };
    prev = r.hash;
    lastSeq = r.seq;
  }
  return { ok: true, count: rows.length };
}

/** Caps what one event may hold, so a device cannot fill the database through the log. */
export function clampAudit<T extends { summary: string; action: string; classLabel: string; details: unknown[] }>(e: T): T {
  let details = Array.isArray(e.details) ? e.details.slice(0, 200) : [];
  if (JSON.stringify(details).length > 20_000) details = [{ note: 'details too large; trimmed by server' }];
  return {
    ...e,
    action: String(e.action).slice(0, 40),
    summary: String(e.summary).slice(0, 500),
    classLabel: String(e.classLabel ?? '').slice(0, 24),
    details,
  };
}
