import type { ReadingCheck } from '../lib/reading';
import { DEFAULT_SETTINGS, type AttendanceHistory, type Settings, type SmsItem, type SyncRecord, type UndoRecord, type Workbook } from '../types';

/** localStorage persistence. Every read is validated; every write tolerates a full or blocked store. */

export const KEYS = {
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

export function loadClassWorkbook(label: string): Workbook | null {
  const v = read(classWorkbookKey(label));
  return isWorkbook(v) ? v : null;
}

export function saveClassWorkbook(label: string, wb: Workbook): void {
  save(classWorkbookKey(label), wb);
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

export function loadAttendanceHistory(label: string): AttendanceHistory {
  const v = read(attHistoryKey(label));
  if (!isRecord(v)) return {};
  const out: AttendanceHistory = {};
  for (const [date, day] of Object.entries(v)) {
    if (!isRecord(day)) continue;
    const cleanDay: Record<string, 'Present' | 'Absent' | ''> = {};
    for (const [name, st] of Object.entries(day)) {
      if (st === 'Present' || st === 'Absent' || st === '') cleanDay[name] = st;
    }
    out[date] = cleanDay;
  }
  return out;
}

export function saveAttendanceHistory(label: string, history: AttendanceHistory): void {
  save(attHistoryKey(label), history);
}

function read(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

/** Returns false when the value could not be stored (quota exceeded, private mode, sandbox). */
export function save(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function clearAll(): void {
  try {
    // Every ShikshaFlow key, including per-class workbooks and attendance histories.
    // Staff profiles, PINs and the activity log survive: clearing the register is itself a logged action.
    const ours = Object.keys(window.localStorage).filter((k) => k.startsWith('shikshaflow.') && k !== 'shikshaflow.users.v1' && k !== 'shikshaflow.audit.v1');
    for (const key of ours) window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable - nothing to clear */
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isWorkbook(v: unknown): v is Workbook {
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
    groqKey: pick('groqKey'),
    groqModel: pick('groqModel') || DEFAULT_SETTINGS.groqModel,
    muted: pick('muted'),
    micLang: pick('micLang'),
    smsLang: smsLang === 'hi' || smsLang === 'te' || smsLang === 'en' || smsLang === 'auto' ? smsLang : 'auto',
    online: pick('online'),
    noisy: pick('noisy'),
    autoRun: pick('autoRun'),
    wisprKey: pick('wisprKey'),
    sarvamKey: pick('sarvamKey'),
    geminiKey: pick('geminiKey'),
  };
}
