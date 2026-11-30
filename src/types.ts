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
}

export interface SyncRecord {
  id: string;
  at: string;
  kind: 'commit' | 'undo';
  summary: string;
  cellCount: number;
  synced: boolean;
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
}

export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

/** Build-time Groq key from `.env.local` (VITE_GROQ_API_KEY). A key saved in Settings wins. */
export const ENV_GROQ_KEY: string = (import.meta.env?.VITE_GROQ_API_KEY ?? '').trim();

export function effectiveGroqKey(settings: Pick<Settings, 'groqKey'>): string {
  return settings.groqKey.trim() || ENV_GROQ_KEY;
}

export const DEFAULT_SETTINGS: Settings = {
  groqKey: '',
  groqModel: DEFAULT_GROQ_MODEL,
  muted: false,
  micLang: 'en-IN',
  smsLang: 'auto',
  online: true,
  noisy: false,
};

export const SMS_TAB = 'SMS Queue';
export const REPORTS_TAB = 'Reports';

/** Map of ISO date (YYYY-MM-DD) -> student name -> status. */
export type AttendanceHistory = Record<string, Record<string, 'Present' | 'Absent' | ''>>;

export function cellKey(sheet: string, rowIndex: number, column: string): string {
  return `${sheet}|${rowIndex}|${column}`;
}
