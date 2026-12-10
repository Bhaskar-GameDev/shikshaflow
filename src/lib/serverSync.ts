import { useSyncExternalStore } from 'react';
import { getEvents, logEvent } from './audit';
import { onWriteSuccess, readJson, writeJson } from './persist';
import { ApiError, api, serverMode, sessionToken } from './schoolServer';
import {
  classWorkbookKey,
  deleteClassWorkbook,
  loadAttendanceHistory,
  loadClassList,
  loadReadingChecks,
  saveAttendanceHistory,
  saveClassList,
  saveClassWorkbook,
  saveReadingChecks,
} from '../store/storage';
import type { StoredHistory, Workbook } from '../types';
import { ensureStudentIds } from './students';
import { historyToIds, rekeyHistory } from './studentHistory';
import type { ReadingCheck } from './reading';

/**
 * Real sync with the school server (replaces the 1.1-second "sync simulated" timer).
 *
 * - Every register / attendance-history write on this phone (whatever screen made it) queues an
 *   upload of that class. Uploads carry the server revision the phone last saw; the server only
 *   accepts them if nobody else saved in between.
 * - The queue lives in localStorage, so changes made offline survive closing the browser and are
 *   uploaded when the connection returns.
 * - If another phone saved first, the school copy is shown, attendance entries that only this
 *   phone had are added to it and uploaded, and this phone's version is kept as a backup.
 * - Classes are downloaded at login and every two minutes; the activity log is uploaded in batches.
 */

type Op = { kind: 'push'; label: string } | { kind: 'rename'; from: string; to: string } | { kind: 'delete'; label: string };

export const QUEUE_KEY = 'shikshaflow.serverQueue.v1';
export const REVS_KEY = 'shikshaflow.serverRev.v1';
export const AUDIT_SENT_KEY = 'shikshaflow.auditSent.v1';
export const conflictCopyKey = (label: string): string => `shikshaflow.conflictCopy.${label}.v1`;

export interface SyncState {
  active: boolean;
  /** Classes with changes not yet on the server. */
  pending: string[];
  lastSyncAt: number | null;
  offline: boolean;
  busy: boolean;
  error: string | null;
  /** Classes the server refused to take from this phone, with the reason. */
  blocked: Record<string, string>;
  /** Logged in without a connection: uploads wait for the next online login. */
  needsLogin: boolean;
}

let state: SyncState = { active: false, pending: [], lastSyncAt: null, offline: false, busy: false, error: null, blocked: {}, needsLogin: false };
const stateListeners = new Set<() => void>();
const pushedListeners = new Set<(label: string) => void>();
const remoteListeners = new Set<(labels: string[]) => void>();
const noticeListeners = new Set<(text: string, tone: 'ok' | 'warn' | 'info') => void>();

function set(patch: Partial<SyncState>): void {
  state = { ...state, ...patch };
  stateListeners.forEach((l) => l());
}

export function getSyncState(): SyncState {
  return state;
}

export function useServerSync(): SyncState {
  return useSyncExternalStore(
    (cb) => {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    () => state,
    () => state,
  );
}

/** A class's changes reached the server. */
export function onPushed(cb: (label: string) => void): () => void {
  pushedListeners.add(cb);
  return () => pushedListeners.delete(cb);
}
/** Classes on this phone were replaced with the school copy: the open screen should re-read them. */
export function onRemoteChange(cb: (labels: string[]) => void): () => void {
  remoteListeners.add(cb);
  return () => remoteListeners.delete(cb);
}
/** Something the teacher should be told (conflicts, refusals). */
export function onSyncNotice(cb: (text: string, tone: 'ok' | 'warn' | 'info') => void): () => void {
  noticeListeners.add(cb);
  return () => noticeListeners.delete(cb);
}
const notice = (text: string, tone: 'ok' | 'warn' | 'info' = 'info'): void => noticeListeners.forEach((l) => l(text, tone));

// ── persisted queue and revisions ──

function loadQueue(): Op[] {
  const v = readJson(QUEUE_KEY);
  return Array.isArray(v) ? (v.filter((o) => o && typeof o === 'object' && typeof (o as Op).kind === 'string') as Op[]) : [];
}
function saveQueue(q: Op[]): void {
  writeJson(QUEUE_KEY, q);
  set({ pending: [...new Set(q.map((o) => (o.kind === 'rename' ? o.to : o.label)))] });
}
function loadRevs(): Record<string, number> {
  const v = readJson(REVS_KEY);
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, number>) : {};
}
function saveRevs(r: Record<string, number>): void {
  writeJson(REVS_KEY, r);
}

function enqueue(op: Op): void {
  const q = loadQueue();
  if (op.kind === 'push' && q.some((o) => o.kind === 'push' && o.label === op.label)) return;
  saveQueue([...q, op]);
  scheduleFlush();
}

/** True while this module itself writes downloaded data (those writes must not be uploaded back). */
let applying = false;
const CLASS_KEY = /^shikshaflow\.class\.(.+)\.v1$/;
const HISTORY_KEY = /^shikshaflow\.attHistory\.(.+)\.v1$/;
/** Reading checks travel with their class (they used to stay on the phone that took them). */
const READING_KEY = /^shikshaflow\.reading\.(.+)\.v1$/;

let unhook: (() => void) | null = null;
function hookWrites(): void {
  unhook ??= onWriteSuccess((key) => {
    if (applying || !state.active) return;
    const m = CLASS_KEY.exec(key) ?? HISTORY_KEY.exec(key) ?? READING_KEY.exec(key);
    // A reading check for a class that is not saved here has nothing to travel with.
    if (m && m[1] !== '_default' && (!READING_KEY.test(key) || readJson(classWorkbookKey(m[1])))) enqueue({ kind: 'push', label: m[1] });
  });
}

/** The headteacher renamed a class on this phone. */
export function classRenamed(from: string, to: string): void {
  if (!state.active) return;
  const revs = loadRevs();
  if (revs[from] === undefined) return; // never reached the server: the upload of `to` creates it
  const q = loadQueue().filter((o) => !(o.kind === 'push' && o.label === from));
  saveQueue([...q, { kind: 'rename', from, to }]);
  scheduleFlush();
}

/** The headteacher deleted a class on this phone. */
export function classDeleted(label: string): void {
  if (!state.active) return;
  const q = loadQueue().filter((o) => !(o.kind === 'push' && o.label === label));
  saveQueue(loadRevs()[label] !== undefined ? [...q, { kind: 'delete', label }] : q);
  scheduleFlush();
}

// ── applying server data on this phone ──

interface ServerClass {
  label: string;
  fileName: string;
  rev: number;
  updatedBy: string;
  workbook: Workbook;
  /** Keyed by Student_ID; by student name in a copy last saved by an older version of the app. */
  history: Days;
}

type Days = Record<string, Record<string, 'Present' | 'Absent' | ''>>;

/**
 * The school's copy with every student on a permanent ID and the history keyed by it. A copy saved
 * by an older version has neither; it is converted here, the same way on every phone.
 */
function withIds(rec: ServerClass): { workbook: Workbook; history: StoredHistory; converted: boolean } {
  const { rev: _ignored, ...wb } = rec.workbook as Workbook & { rev?: number };
  const base: Workbook = { ...wb, classLabel: rec.label };
  const identified = ensureStudentIds(base);
  const out = historyToIds(rec.history, identified);
  return { ...out, converted: identified !== base || out.workbook !== identified || out.history !== rec.history };
}

/**
 * Reading checks are only ever added (and renamed with their student), so two copies are joined by
 * check id: the school's version of a check wins, and checks only this phone has are kept.
 */
export function mergeReading(server: ReadingCheck[], local: ReadingCheck[]): { merged: ReadingCheck[]; added: number } {
  const ids = new Set(server.map((c) => c.id));
  const mine = local.filter((c) => !ids.has(c.id));
  return { merged: [...server, ...mine].sort((a, b) => a.at.localeCompare(b.at)), added: mine.length };
}

function isReadingCheck(c: unknown): c is ReadingCheck {
  const r = c as Partial<ReadingCheck> | null;
  return !!r && typeof r.id === 'string' && typeof r.student === 'string' && typeof r.at === 'string' && typeof r.wpm === 'number' && typeof r.accuracy === 'number';
}

/**
 * Saves the school's copy of a class on this phone. Returns how many things this phone now has that
 * the school does not (reading checks taken here, a copy converted to student IDs): above zero, the
 * class is uploaded again.
 */
function applyServerClass(rec: ServerClass, merged?: { workbook: Workbook; history: StoredHistory; converted: boolean }): number {
  applying = true;
  try {
    const school = merged ?? withIds(rec);
    const { reading: theirs, ...wb } = school.workbook as Workbook & { reading?: unknown };
    saveClassWorkbook(rec.label, wb, { force: true });
    saveAttendanceHistory(rec.label, school.history);
    const local = loadReadingChecks(rec.label);
    const reading = mergeReading(Array.isArray(theirs) ? theirs.filter(isReadingCheck) : [], local);
    if (JSON.stringify(reading.merged) !== JSON.stringify(local)) saveReadingChecks(rec.label, reading.merged);
    const list = loadClassList();
    if (!list.some((c) => c.label === rec.label)) saveClassList([...list, { label: rec.label, fileName: rec.fileName, createdAt: new Date().toISOString() }]);
    return reading.added + (school.converted ? 1 : 0);
  } finally {
    applying = false;
  }
}

function removeLocalClass(label: string): void {
  applying = true;
  try {
    deleteClassWorkbook(label);
    saveClassList(loadClassList().filter((c) => c.label !== label));
  } finally {
    applying = false;
  }
}

/**
 * Adds to the school's history the entries only this phone has. Where both have a value for the
 * same student and day, the school's value stays. Returns the merged history and the counts.
 */
export function mergeHistory(server: Days, local: Days): { merged: Days; added: number; differing: number } {
  const merged: Days = {};
  for (const [d, day] of Object.entries(server)) merged[d] = { ...day };
  let added = 0;
  let differing = 0;
  for (const [d, day] of Object.entries(local)) {
    for (const [name, st] of Object.entries(day)) {
      if (!st) continue;
      const theirs = merged[d]?.[name];
      if (!theirs) {
        merged[d] = { ...(merged[d] ?? {}), [name]: st };
        added++;
      } else if (theirs !== st) differing++;
    }
  }
  return { merged, added, differing };
}

// ── talking to the server ──

async function push(label: string): Promise<void> {
  const raw = readJson(classWorkbookKey(label)) as (Workbook & { rev?: number }) | null;
  if (!raw || !Array.isArray(raw.sheets)) return;
  const { rev: _localRev, ...register } = raw;
  // The class's reading checks ride inside the register the server stores, so they need no table of their own.
  const workbook = { ...register, reading: loadReadingChecks(label) };
  const history = loadAttendanceHistory(label);
  const revs = loadRevs();
  const baseRev = revs[label] ?? 0;
  try {
    const res = await api<{ rev: number }>(`classes/${encodeURIComponent(label)}`, { method: 'PUT', body: { workbook, history, baseRev } });
    saveRevs({ ...loadRevs(), [label]: res.rev });
    const { [label]: _cleared, ...blocked } = state.blocked;
    set({ blocked });
    pushedListeners.forEach((l) => l(label));
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409) throw e;
    const current = (e.body.current ?? null) as ServerClass | null;
    if (!current) {
      // Deleted on the server since this phone last saw it: try again as a new class.
      const { [label]: _gone, ...rest } = loadRevs();
      saveRevs(rest);
      enqueue({ kind: 'push', label });
      return;
    }
    writeJson(conflictCopyKey(label), { at: new Date().toISOString(), workbook, history });
    // Both copies are put on the school register's student IDs before they are compared.
    const school = withIds(current);
    const mine = rekeyHistory(history, register as Workbook, school.workbook);
    const { merged, added, differing } = baseRev > 0 ? mergeHistory(school.history, mine) : { merged: school.history, added: 0, differing: 0 };
    const readingAdded = applyServerClass(current, { ...school, history: merged as StoredHistory });
    saveRevs({ ...loadRevs(), [label]: current.rev });
    if (added > 0 || readingAdded > 0) enqueue({ kind: 'push', label });
    remoteListeners.forEach((l) => l([label]));
    const parts = [`Class ${label} was also changed on another phone (by ${current.updatedBy}). You are seeing the school copy.`];
    if (added) parts.push(`${added} attendance mark${added === 1 ? '' : 's'} from this phone were added to it.`);
    if (differing) parts.push(`${differing} mark${differing === 1 ? '' : 's'} differed; the school copy was kept - check them.`);
    if (!added && !differing && baseRev > 0) parts.push('Check your last change and make it again if it is missing.');
    notice(parts.join(' '), 'warn');
    logEvent('tab_conflict', `Class ${label}: school server had a newer copy (saved by ${current.updatedBy})`, {
      classLabel: label,
      details: [{ text: `${added} marks added from this phone, ${differing} differing marks kept from the school copy` }],
    });
  }
}

async function runOp(op: Op): Promise<void> {
  if (op.kind === 'push') return push(op.label);
  if (op.kind === 'delete') {
    try {
      await api(`classes/${encodeURIComponent(op.label)}`, { method: 'DELETE' });
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
    }
    const { [op.label]: _gone, ...rest } = loadRevs();
    saveRevs(rest);
    return;
  }
  await api(`classes/${encodeURIComponent(op.from)}/rename`, { method: 'POST', body: { to: op.to } });
  const list = await api<{ classes: { label: string; rev: number }[] }>('classes');
  const { [op.from]: _old, ...rest } = loadRevs();
  const moved = list.classes.find((c) => c.label === op.to);
  saveRevs(moved ? { ...rest, [op.to]: moved.rev } : rest);
}

let flushing = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleFlush(delay = 1200): void {
  if (!state.active) return;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flush(), delay);
}

/** Sends queued changes now. Renames and deletes go before uploads. */
export async function flush(): Promise<void> {
  if (!state.active || flushing || !sessionToken()) return;
  flushing = true;
  set({ busy: true });
  try {
    for (;;) {
      const q = loadQueue();
      const op = q.find((o) => o.kind !== 'push') ?? q[0];
      if (!op) break;
      // Off the queue before it runs: a conflict may queue the same class again, and that new
      // entry must survive. A temporary failure puts the operation back at the front.
      const at = q.indexOf(op);
      saveQueue([...q.slice(0, at), ...q.slice(at + 1)]);
      try {
        await runOp(op);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 0 || e.status === 401 || e.status >= 500 || e.status === 429)) {
          const rest = loadQueue().filter((o) => !(op.kind === 'push' && o.kind === 'push' && o.label === op.label));
          saveQueue([op, ...rest]);
          set({ offline: e.status === 0, error: e.status === 0 ? null : e.message });
          return;
        }
        // The server refused this change for good (no permission, damaged register): stop retrying it.
        const label = op.kind === 'rename' ? op.from : op.label;
        const msg = e instanceof Error ? e.message : 'Refused by the school server.';
        set({ blocked: { ...state.blocked, [label]: msg } });
        notice(`Class ${label} could not be saved to the school server: ${msg} It is still saved on this phone.`, 'warn');
      }
    }
    try {
      await uploadAudit();
    } catch (e) {
      // The log is retried on the next round; registers already went up.
      if (e instanceof ApiError && e.status === 0) {
        set({ offline: true });
        return;
      }
    }
    set({ offline: false, error: null, lastSyncAt: Date.now() });
  } catch {
    /* never reject: callers fire and forget */
  } finally {
    flushing = false;
    set({ busy: false });
  }
}

/** The sent-ids text this tab last wrote or read, so the half-minute flush need not re-read it. */
let sentRawSeen: string | null = null;
let sentIdsSeen = new Set<string>();

/** The ids the server already has. Re-parsed only when the stored text is not the one we last saw. */
function loadSentIds(): Set<string> {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(AUDIT_SENT_KEY);
  } catch {
    /* storage unavailable: treat as nothing sent */
  }
  if (raw === null) {
    sentRawSeen = null;
    sentIdsSeen = new Set();
  } else if (raw !== sentRawSeen) {
    const parsed: unknown = readJson(AUDIT_SENT_KEY);
    sentRawSeen = raw;
    sentIdsSeen = new Set(Array.isArray(parsed) ? (parsed as string[]) : []);
  }
  return sentIdsSeen;
}

/** Uploads activity-log events the server has not received yet. */
export async function uploadAudit(): Promise<void> {
  const sent = loadSentIds();
  const all = getEvents();
  const unsent = all.filter((e) => !sent.has(e.id)).reverse(); // oldest first
  if (unsent.length === 0) return;
  // Only ids still in the local log need remembering.
  const live = new Set(all.map((e) => e.id));
  for (let i = 0; i < unsent.length; i += 200) {
    const batch = unsent.slice(i, i + 200);
    await api('audit', { method: 'POST', body: { events: batch } });
    for (const e of batch) sent.add(e.id);
    const out = [...sent].filter((id) => live.has(id));
    writeJson(AUDIT_SENT_KEY, out);
    sentRawSeen = JSON.stringify(out);
    sentIdsSeen = sent;
  }
}

/** Per class, the stored register text last confirmed to parse, so a pull re-parses only what changed. */
const heldRawSeen = new Map<string, string>();

/** Downloads classes changed on the server; removes classes that were deleted or unassigned. */
export async function pull(role: 'teacher' | 'headteacher'): Promise<void> {
  if (!state.active || !sessionToken()) return;
  set({ busy: true });
  try {
    const { classes } = await api<{ classes: { label: string; rev: number }[] }>('classes');
    const pendingLabels = new Set(loadQueue().map((o) => (o.kind === 'rename' ? o.to : o.label)));
    const revs = loadRevs();
    const changed: string[] = [];
    const localLabels = new Set(loadClassList().map((c) => c.label));
    // Whether this phone still holds a readable copy of the class. A register that will not parse
    // counts as not held, so a damaged one is fetched again rather than kept. The text is parsed
    // only when it is not the text we last checked for that class, which keeps an unchanged class
    // off the JSON.parse path: every pull used to parse every register in full.
    const heldHere = (label: string): boolean => {
      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(classWorkbookKey(label));
      } catch {
        return false;
      }
      if (raw === null || raw === '' || raw === 'null') {
        heldRawSeen.delete(label);
        return false;
      }
      if (heldRawSeen.get(label) === raw) return true;
      if (readJson(classWorkbookKey(label)) === null) {
        heldRawSeen.delete(label);
        return false;
      }
      heldRawSeen.set(label, raw);
      return true;
    };
    for (const meta of classes) {
      if (pendingLabels.has(meta.label)) continue;
      if (revs[meta.label] === meta.rev && localLabels.has(meta.label) && heldHere(meta.label)) continue;
      const { class: rec } = await api<{ class: ServerClass }>(`classes/${encodeURIComponent(meta.label)}`);
      // Reading checks taken on this phone that the school copy lacks are uploaded on top of it.
      if (applyServerClass(rec) > 0) enqueue({ kind: 'push', label: meta.label });
      revs[meta.label] = rec.rev;
      changed.push(meta.label);
    }
    const onServer = new Set(classes.map((c) => c.label));
    for (const label of Object.keys(revs)) {
      if (onServer.has(label) || pendingLabels.has(label)) continue;
      removeLocalClass(label);
      delete revs[label];
      changed.push(label);
    }
    saveRevs(revs);
    // The headteacher's phone uploads classes that exist only here (for example, made before the
    // school server was set up). Teachers cannot create classes on the server.
    if (role === 'headteacher') {
      for (const c of loadClassList()) if (!onServer.has(c.label) && revs[c.label] === undefined && !pendingLabels.has(c.label)) enqueue({ kind: 'push', label: c.label });
    }
    if (changed.length) remoteListeners.forEach((l) => l(changed));
    set({ offline: false, error: null, lastSyncAt: Date.now() });
  } catch (e) {
    if (e instanceof ApiError) set({ offline: e.status === 0, error: e.status === 0 ? null : e.message });
  } finally {
    set({ busy: false });
  }
  await flush();
}

let timers: ReturnType<typeof setInterval>[] = [];
let currentRole: 'teacher' | 'headteacher' = 'teacher';
const onOnline = (): void => void flush();
const onVisible = (): void => {
  if (document.visibilityState === 'visible') void pull(currentRole);
};

/** Starts syncing for the logged-in staff member (server mode only). */
export function startSync(role: 'teacher' | 'headteacher'): void {
  if (!serverMode()) return;
  currentRole = role;
  hookWrites();
  set({ active: true, needsLogin: !sessionToken(), pending: [...new Set(loadQueue().map((o) => (o.kind === 'rename' ? o.to : o.label)))] });
  void pull(role);
  timers.forEach(clearInterval);
  timers = [setInterval(() => void flush(), 30_000), setInterval(() => void pull(currentRole), 120_000)];
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
}

/** Stops syncing (logout). Queued changes stay queued for the next login. */
export function stopSync(): void {
  timers.forEach(clearInterval);
  timers = [];
  if (flushTimer) clearTimeout(flushTimer);
  window.removeEventListener('online', onOnline);
  document.removeEventListener('visibilitychange', onVisible);
  set({ active: false, busy: false });
}

/** Test hook. */
export function resetSyncForTests(): void {
  stopSync();
  unhook?.();
  unhook = null;
  state = { active: false, pending: [], lastSyncAt: null, offline: false, busy: false, error: null, blocked: {}, needsLogin: false };
}

