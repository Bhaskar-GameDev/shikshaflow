import { SERVER_KEY, serverInfo } from './lib/schoolServer';
/** Shared domain types for ShikshaFlow. */

export type CellValue = string | number | null;
export type Row = Record<string, CellValue>;

export interface SheetData {
  name: string;
  columns: string[];
  rows: Row[];
}

export interface Workbook {
  fileName: string;
  /** Short class label such as "6A". Empty when it cannot be detected in an uploaded workbook. */
  classLabel: string;
  isDemo: boolean;
  sheets: SheetData[];
  /**
   * Storage revision, bumped on every save. A tab may only overwrite the revision it last read,
   * so two open tabs can no longer silently undo each other's saves (SF-09).
   */
  rev?: number;
  /**
   * Students who are no longer in the register, by Student_ID. Their dated attendance stays in the
   * history under that ID; this keeps the name it belongs to (for the Excel backup).
   */
  left?: Record<string, FormerStudent>;
}

export interface FormerStudent {
  name: string;
  roll?: CellValue;
}

export type Lang = 'hi' | 'te' | 'en';

export const LANG_LABEL: Record<Lang, string> = {
  hi: 'हिंदी',
  te: 'తెలుగు',
  en: 'English',
};

export interface SmsItem {
  id: string;
  commitId: string;
  studentName: string;
  roll: string;
  phone: string;
  lang: Lang;
  text: string;
  status: SmsStatus;
  createdAt: string;
}

/**
 * Queued: drafted, still on this phone. Opened: handed to the phone's SMS app, but the app cannot
 * see whether the teacher pressed send, so it is NOT counted as sent until they say so (SF-40).
 * Sent: the teacher confirmed it went.
 */
export type SmsStatus = 'Queued' | 'Opened' | 'Sent';

export interface CellChange {
  sheet: string;
  rowIndex: number;
  column: string;
  oldValue: CellValue;
  newValue: CellValue;
}

export interface RemovedRow {
  sheet: string;
  rowIndex: number;
  row: Row;
}

export interface UndoRecord {
  id: string;
  at: string;
  summary: string;
  cells: CellChange[];
  /** Rows appended by the commit, per sheet. They are always at the end of the sheet. */
  appended: { sheet: string; count: number }[];
  removedRows?: RemovedRow[];
  smsIds: string[];
  /** Estimated teacher time this commit saved, so undo can take it back off the counter. */
  savedSeconds?: number;
  /** Tabs as they were before a column / tab change (null = the tab did not exist); undo restores them. */
  sheetSnapshots?: { name: string; sheet: SheetData | null }[];
  /** Attendance date (YYYY-MM-DD) the commit was saved to; undo only replays on that day's register. */
  date?: string;
  /** Multi-grade commits: the same commit's changes in the teacher's other classes. */
  otherClasses?: { label: string; undo: UndoRecord }[];
}

export interface SyncRecord {
  id: string;
  at: string;
  kind: 'commit' | 'undo';
  summary: string;
  cellCount: number;
  synced: boolean;
  /** Who confirmed it, and in which class (role-based audit trail). */
  by?: string;
  classLabel?: string;
}

export type SmsLangSetting = 'auto' | Lang;

export interface Settings {
  groqKey: string;
  groqModel: string;
  muted: boolean;
  micLang: string;
  smsLang: SmsLangSetting;
  online: boolean;
  /** Run the agent as soon as a dictation app (Wispr Flow) finishes typing into the command box. */
  autoRun: boolean;
  /** Wispr Flow API key. Empty -> the phone's own speech recognition. */
  wisprKey: string;
  /** Sarvam AI speech-to-text key. Empty -> the school server's key, if it has one. */
  sarvamKey: string;
  /** Google Gemini key for understanding commands. Empty -> the school server's key, if it has one. */
  geminiKey: string;
}

export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

/**
 * Which key an AI / speech call uses. A key typed into Settings (single-device, self-hosted use)
 * wins; otherwise, when the school server holds a key for that service, SERVER_KEY routes the call
 * through the server's proxy. Keys are never built into the app any more: `VITE_*` keys ended up
 * in the public JavaScript bundle for anyone to copy (SF-13).
 */
export function effectiveGroqKey(settings: Pick<Settings, 'groqKey'>): string {
  return settings.groqKey.trim() || (serverInfo()?.ai.groq ? SERVER_KEY : '');
}

export function effectiveGeminiKey(settings: Pick<Settings, 'geminiKey'>): string {
  return settings.geminiKey.trim() || (serverInfo()?.ai.gemini ? SERVER_KEY : '');
}

export function effectiveSarvamKey(settings: Pick<Settings, 'sarvamKey'>): string {
  return settings.sarvamKey.trim() || (serverInfo()?.ai.sarvam ? SERVER_KEY : '');
}

export const DEFAULT_SETTINGS: Settings = {
  groqKey: '',
  groqModel: DEFAULT_GROQ_MODEL,
  muted: false,
  micLang: 'en-IN',
  smsLang: 'auto',
  online: true,
  autoRun: true,
  wisprKey: '',
  sarvamKey: '',
  geminiKey: '',
};

export const SMS_TAB = 'SMS Queue';
export const REPORTS_TAB = 'Reports';

/**
 * Map of ISO date (YYYY-MM-DD) -> student NAME -> status. This is the view that reports, the
 * needs-attention list and the agent read; it is built from StoredHistory for the current roster.
 */
export type AttendanceHistory = Record<string, Record<string, 'Present' | 'Absent' | ''>>;

declare const keyedByStudentId: unique symbol;
/**
 * Map of ISO date -> student KEY -> status, as saved on the phone and on the school server. The key
 * is the student's permanent Student_ID, so a rename changes nothing here and a new student who
 * takes a former student's name starts with no history. See lib/studentHistory.ts.
 */
export type StoredHistory = Record<string, Record<string, 'Present' | 'Absent' | ''>> & { readonly [keyedByStudentId]: true };

export function cellKey(sheet: string, rowIndex: number, column: string): string {
  return `${sheet}|${rowIndex}|${column}`;
}
