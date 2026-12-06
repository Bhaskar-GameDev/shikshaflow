import type { CellValue } from '../types';

const pad = (n: number): string => String(n).padStart(2, '0');

/** 2026-11-28 */
export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 2026-11-28 09:15 */
export function toTimestamp(d: Date): string {
  return `${toISODate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 28-11-2026, the order Indian parents and portals expect. */
export function toDisplayDate(d: Date): string {
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

/** The `count` most recent school days before `from` (Sundays skipped), newest first. */
export function previousSchoolDays(from: Date, count: number): Date[] {
  const days: Date[] = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  while (days.length < count) {
    cursor.setDate(cursor.getDate() - 1);
    if (cursor.getDay() !== 0) days.push(new Date(cursor));
  }
  return days;
}

/**
 * Reads a date cell from a workbook in any of the shapes teachers actually use
 * (ISO, DD-MM-YYYY, DD/MM/YYYY, Excel serial) and returns YYYY-MM-DD, or null.
 */
export function normalizeDateCell(value: CellValue): string | null {
  if (value === null || value === '') return null;
  if (typeof value === 'number') {
    if (value < 20000 || value > 80000) return null;
    const ms = Math.round((value - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const text = value.trim();
  // Indian registers write day first (05/12/2026 = 5 December). A date that does not exist
  // ("31-02-2026") is rejected instead of rolling over into March (SF-35).
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(text);
  if (dmy) return validDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  return null;
}

/** YYYY-MM-DD when the date exists on the calendar, else null. */
function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function shortTime(isoLike: string): string {
  const d = new Date(isoLike);
  if (Number.isNaN(d.getTime())) return isoLike;
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
