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
  status: 'Queued' | 'Sent';
  createdAt: string;
}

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
  noisy: boolean;
  /** Run the agent as soon as a dictation app (Wispr Flow) finishes typing into the command box. */
  autoRun: boolean;
  /** Wispr Flow API key. Empty -> VITE_WISPR_API_KEY, else mock mode (browser speech). */
  wisprKey: string;
  /** Sarvam AI speech-to-text key. Empty -> VITE_SARVAM_API_KEY. */
  sarvamKey: string;
  /** Google Gemini key for understanding commands. Empty -> VITE_GEMINI_API_KEY. */
  geminiKey: string;
}

export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

/** Build-time Groq key from `.env.local` (VITE_GROQ_API_KEY). A key saved in Settings wins. */
/** A key from the build environment; the unedited placeholders from .env.example count as "not set". */
export function envKey(value: string | undefined): string {
  const v = (value ?? '').trim();
  return /^your_.*_here$/i.test(v) || /^(changeme|placeholder|xxx+)$/i.test(v) ? '' : v;
}

export const ENV_GROQ_KEY: string = envKey(import.meta.env?.VITE_GROQ_API_KEY);

export function effectiveGroqKey(settings: Pick<Settings, 'groqKey'>): string {
  return settings.groqKey.trim() || ENV_GROQ_KEY;
}

/** Build-time Sarvam key from `.env.local` (VITE_SARVAM_API_KEY). A key saved in Settings wins. */
export const ENV_SARVAM_KEY: string = envKey(import.meta.env?.VITE_SARVAM_API_KEY);

/** Build-time Gemini key from `.env.local` (VITE_GEMINI_API_KEY). A key saved in Settings wins. */
export const ENV_GEMINI_KEY: string = envKey(import.meta.env?.VITE_GEMINI_API_KEY);

export function effectiveGeminiKey(settings: Pick<Settings, 'geminiKey'>): string {
  return settings.geminiKey.trim() || ENV_GEMINI_KEY;
}

export function effectiveSarvamKey(settings: Pick<Settings, 'sarvamKey'>): string {
  return settings.sarvamKey.trim() || ENV_SARVAM_KEY;
}

export const DEFAULT_SETTINGS: Settings = {
  groqKey: '',
  groqModel: DEFAULT_GROQ_MODEL,
  muted: false,
  micLang: 'en-IN',
  smsLang: 'auto',
  online: true,
  noisy: false,
  autoRun: true,
  wisprKey: '',
  sarvamKey: '',
  geminiKey: '',
};

export const SMS_TAB = 'SMS Queue';
export const REPORTS_TAB = 'Reports';

/** Map of ISO date (YYYY-MM-DD) -> student name -> status. */
export type AttendanceHistory = Record<string, Record<string, 'Present' | 'Absent' | ''>>;

export function cellKey(sheet: string, rowIndex: number, column: string): string {
  return `${sheet}|${rowIndex}|${column}`;
}
