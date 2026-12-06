import { inspectWorkbook } from '../agent/schema';
import type { CellValue, StoredHistory, Workbook } from '../types';
import { toISODate } from './dates';
import { STUDENT_ID_COL } from './students';

/**
 * Day-wise attendance.
 *
 * A register has ONE status column, so it can only show one day at a time. The dated
 * history (ISO date -> Student_ID -> status) is the source of truth; the status
 * column is just the view of the selected day. Every time a register is opened, a class
 * is switched, the date is changed or midnight passes, the column is reloaded from the
 * history for that day - blank when the day has no roll call yet - so yesterday's marks
 * can never be carried into (or saved as) today.
 */

export type DayStatus = 'Present' | 'Absent' | '';
/** One day's marks by student key: the Student_ID, or the name for a row that has no ID yet. */
export type DaySnapshot = Record<string, DayStatus>;

function studentKey(row: Record<string, CellValue>, name: string): string {
  return String(row[STUDENT_ID_COL] ?? '').trim() || name;
}

export function classifyStatus(v: CellValue | undefined): DayStatus {
  const t = String(v ?? '').trim().toLowerCase();
  if (/^(p|present)$/.test(t)) return 'Present';
  if (/^(a|ab|absent|leave|l)$/.test(t)) return 'Absent';
  return '';
}

function attendanceColumns(wb: Workbook): { sheet: string; name: string; status: string } | null {
  const att = inspectWorkbook(wb).attendance;
  if (!att || !att.cols.name || !att.cols.status) return null;
  return { sheet: att.name, name: att.cols.name, status: att.cols.status };
}

/** The register's current status column as a dated-history entry, or null if nothing is marked. */
export function snapshotDay(wb: Workbook): DaySnapshot | null {
  const cols = attendanceColumns(wb);
  if (!cols) return null;
  const sheet = wb.sheets.find((s) => s.name === cols.sheet);
  if (!sheet) return null;
  const day: DaySnapshot = {};
  let any = false;
  for (const r of sheet.rows) {
    const name = String(r[cols.name] ?? '').trim();
    if (!name) continue;
    const key = studentKey(r, name);
    day[key] = classifyStatus(r[cols.status]);
    if (day[key]) any = true;
  }
  return any ? day : null;
}

/**
 * Stores the register's marks under `date` (or removes the day when nothing is marked). Marks of
 * students who have since left the register stay in the day: they are part of the record.
 */
export function recordDay(history: StoredHistory, wb: Workbook, date: string): StoredHistory {
  const day = snapshotDay(wb);
  const kept: DaySnapshot = {};
  const left = wb.left ?? {};
  for (const [key, st] of Object.entries(history[date] ?? {})) if (left[key] && st) kept[key] = st;
  const next: Record<string, DaySnapshot> = { ...history };
  if (day) next[date] = { ...kept, ...day };
  else if (Object.keys(kept).length > 0) next[date] = kept;
  else delete next[date];
  return next as StoredHistory;
}

/** Loads `date` from the history into the register's status column (blank for an unmarked day). */
export function hydrateDay(wb: Workbook, history: StoredHistory, date: string): Workbook {
  const cols = attendanceColumns(wb);
  if (!cols) return wb;
  const day = history[date];
  return {
    ...wb,
    sheets: wb.sheets.map((s) => {
      if (s.name !== cols.sheet) return s;
      // Keep the register's own vocabulary: single-letter registers stay P / A.
      const values = s.rows.map((r) => String(r[cols.status] ?? '').trim()).filter(Boolean);
      const letters = values.length > 0 && values.every((v) => /^[pa]$/i.test(v));
      const word = (st: DayStatus): string => (st === '' ? '' : letters ? st[0] : st);
      return {
        ...s,
        rows: s.rows.map((r) => {
          const name = String(r[cols.name] ?? '').trim();
          return { ...r, [cols.status]: word(day?.[studentKey(r, name)] ?? '') };
        }),
      };
    }),
  };
}

export function todayISO(now: Date = new Date()): string {
  return toISODate(now);
}

/** `date` (YYYY-MM-DD) at the current wall-clock time, so a back-filled entry is stamped on that day. */
export function atDate(date: string, now: Date = new Date()): Date {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return now;
  return new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds());
}
