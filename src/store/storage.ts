import type { ReadingCheck } from '../lib/reading';
import { readJson, writeJson } from '../lib/persist';
import { DEFAULT_SETTINGS, type StoredHistory, type Settings, type SmsItem, type SyncRecord, type UndoRecord, type Workbook } from '../types';

/** localStorage persistence. Every read is validated; every write tolerates a full or blocked store. */

/** Global storage format version (see migrations.ts). Survives "Clear register". */
export const SCHEMA_VERSION_KEY = 'shikshaflow.schemaVersion';

export const KEYS = {
  demoPending: 'shikshaflow.demoPending.v1',
  workbook: 'shikshaflow.workbook.v1',
  sms: 'shikshaflow.smsQueue.v1',
  undo: 'shikshaflow.undoStack.v1',
  sync: 'shikshaflow.syncQueue.v1',
  settings: 'shikshaflow.settings.v1',
  classList: 'shikshaflow.classList.v1',
  activeClass: 'shikshaflow.activeClass.v1',
} as const;

/** Returns the localStorage key for a saved class workbook. */
export function classWorkbookKey(label: string): string {
  return `shikshaflow.class.${label}.v1`;
}

export interface ClassMeta {
  label: string;
  fileName: string;
  createdAt: string;
}

export function loadClassList(): ClassMeta[] {
  const v = read(KEYS.classList);
  if (!Array.isArray(v)) return [];
  return v.filter(
    (c): c is ClassMeta =>
      typeof (c as ClassMeta).label === 'string' && typeof (c as ClassMeta).fileName === 'string',
  );
}

export function saveClassList(list: ClassMeta[]): void {
  save(KEYS.classList, list);
}

export function loadActiveClassLabel(): string | null {
  const v = read(KEYS.activeClass);
  return typeof v === 'string' ? v : null;
}

export function saveActiveClassLabel(label: string): void {
  save(KEYS.activeClass, label);
}

/** The revision of each class register this tab last read or wrote. */
const seenRev = new Map<string, number>();

export function rememberClassRevision(workbook: Workbook): void {
  seenRev.set(workbook.classLabel, workbook.rev ?? 0);
}

export function loadClassWorkbook(label: string): Workbook | null {
  const v = read(classWorkbookKey(label));
  if (!isWorkbook(v)) return null;
  rememberClassRevision(v);
  return v;
}

/** Revision currently in storage for a class (0 when missing or unversioned). */
export function storedClassRev(label: string): number {
  const v = read(classWorkbookKey(label));
  return isRecord(v) && typeof v.rev === 'number' ? v.rev : 0;
}

/** True when another tab saved this class after this tab last read it. */
export function classChangedElsewhere(label: string): boolean {
  return seenRev.has(label) && storedClassRev(label) !== seenRev.get(label);
}

export type SaveResult = 'saved' | 'unchanged' | 'conflict' | 'failed';

const withoutRev = (wb: Workbook): string => JSON.stringify({ ...wb, rev: 0 });

/**
 * Saves a class register.
 * - 'conflict': another tab saved a different version since this tab read it; nothing was written.
 *   The caller must reload (loadClassWorkbook) instead of overwriting the other tab's work.
 * - 'unchanged': storage already holds exactly this register.
 * `force` is for deliberate replacements (upload, demo seed, new class).
 */
export function saveClassWorkbook(label: string, wb: Workbook, opts: { force?: boolean } = {}): SaveResult {
  const key = classWorkbookKey(label);
  const stored = read(key);
  const storedWb = isWorkbook(stored) ? stored : null;
  const storedRev = storedWb && typeof storedWb.rev === 'number' ? storedWb.rev : 0;
  if (storedWb && withoutRev(storedWb) === withoutRev(wb)) {
    seenRev.set(label, storedRev);
    return 'unchanged';
  }
  if (!opts.force && storedWb && seenRev.has(label) && seenRev.get(label) !== storedRev) return 'conflict';
  const rev = storedRev + 1;
  if (!save(key, { ...wb, rev })) return 'failed';
  seenRev.set(label, rev);
  return 'saved';
}

/** Test hook. */
export function resetRevisionsForTests(): void {
  seenRev.clear();
}

export function deleteClassWorkbook(label: string): void {
  try {
    window.localStorage.removeItem(classWorkbookKey(label));
    window.localStorage.removeItem(attHistoryKey(label));
    window.localStorage.removeItem(readingKey(label));
  } catch { /* ignore */ }
}

export function readingKey(label: string): string {
  return `shikshaflow.reading.${label || '_default'}.v1`;
}

export function loadReadingChecks(label: string): ReadingCheck[] {
  return loadList<ReadingCheck>(
    readingKey(label),
    (i) => typeof i.id === 'string' && typeof i.student === 'string' && typeof i.wpm === 'number' && typeof i.accuracy === 'number',
  );
}

export function saveReadingChecks(label: string, checks: ReadingCheck[]): void {
  save(readingKey(label), checks);
}

export function attHistoryKey(label: string): string {
  return `shikshaflow.attHistory.${label || '_default'}.v1`;
}

/** A class's dated attendance, keyed by Student_ID (see lib/studentHistory.ts). */
export function loadAttendanceHistory(label: string): StoredHistory {
  return parseAttendanceHistory(read(attHistoryKey(label)));
}

export function parseAttendanceHistory(v: unknown): StoredHistory {
  const out = {} as Record<string, Record<string, 'Present' | 'Absent' | ''>> as StoredHistory;
  if (!isRecord(v)) return out;
  for (const [date, day] of Object.entries(v)) {
    if (!isRecord(day)) continue;
    const cleanDay: Record<string, 'Present' | 'Absent' | ''> = {};
    for (const [name, st] of Object.entries(day)) {
      if (st === 'Present' || st === 'Absent' || st === '') cleanDay[name] = st;
    }
    (out as Record<string, typeof cleanDay>)[date] = cleanDay;
  }
  return out;
}

export function saveAttendanceHistory(label: string, history: StoredHistory): boolean {
  return save(attHistoryKey(label), history);
}

function read(key: string): unknown {
  return readJson(key);
}

/** Returns false when the value could not be stored (quota exceeded, private mode, sandbox); the failure is also reported to the store. */
export function save(key: string, value: unknown): boolean {
  return writeJson(key, value);
}

export function clearAll(): void {
  try {
    // Every ShikshaFlow key, including per-class workbooks and attendance histories.
    // Staff profiles, PINs, the activity log and the storage version survive: clearing the register is itself a logged action.
    const keep = new Set(['shikshaflow.users.v1', 'shikshaflow.audit.v1', 'shikshaflow.pinFailures.v1', SCHEMA_VERSION_KEY]);
    const ours = Object.keys(window.localStorage).filter((k) => k.startsWith('shikshaflow.') && !keep.has(k));
    for (const key of ours) window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable - nothing to clear */
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function isWorkbook(v: unknown): v is Workbook {
  if (!isRecord(v) || typeof v.fileName !== 'string' || typeof v.classLabel !== 'string') return false;
  if (!Array.isArray(v.sheets) || v.sheets.length === 0) return false;
  return v.sheets.every(
    (s) =>
      isRecord(s) &&
      typeof s.name === 'string' &&
      Array.isArray(s.columns) &&
      s.columns.every((c) => typeof c === 'string') &&
      Array.isArray(s.rows) &&
      s.rows.every(isRecord),
  );
}

export function loadWorkbook(): Workbook | null {
  const v = read(KEYS.workbook);
  return isWorkbook(v) ? v : null;
}

function loadList<T>(key: string, check: (item: Record<string, unknown>) => boolean): T[] {
  const v = read(key);
  if (!Array.isArray(v)) return [];
  return v.filter((item): item is T & Record<string, unknown> => isRecord(item) && check(item)) as T[];
}

export function loadSmsQueue(): SmsItem[] {
  return loadList<SmsItem>(KEYS.sms, (i) => typeof i.id === 'string' && typeof i.text === 'string' && typeof i.phone === 'string');
}

export function loadUndoStack(): UndoRecord[] {
  return loadList<UndoRecord>(
    KEYS.undo,
    (i) => typeof i.id === 'string' && Array.isArray(i.cells) && Array.isArray(i.appended) && Array.isArray(i.smsIds),
  );
}

export function loadSyncLog(): SyncRecord[] {
  return loadList<SyncRecord>(KEYS.sync, (i) => typeof i.id === 'string' && typeof i.synced === 'boolean');
}

export function loadSettings(): Settings {
  const v = read(KEYS.settings);
  if (!isRecord(v)) return { ...DEFAULT_SETTINGS };
  const pick = <K extends keyof Settings>(key: K): Settings[K] =>
    typeof v[key] === typeof DEFAULT_SETTINGS[key] ? (v[key] as Settings[K]) : DEFAULT_SETTINGS[key];
  const smsLang = v.smsLang;
  return {
    groqModel: pick('groqModel') || DEFAULT_SETTINGS.groqModel,
    muted: pick('muted'),
    micLang: pick('micLang'),
    smsLang: smsLang === 'hi' || smsLang === 'te' || smsLang === 'en' || smsLang === 'auto' ? smsLang : 'auto',
    // "Simulate offline" is a demo switch for this sitting only. Saved, it left the app quietly
    // offline (no AI, no cloud speech) after the next reload with nothing to say why.
    online: true,
    autoRun: pick('autoRun'),
  };
}
