import { inspectWorkbook } from '../agent/schema';
import type { AttendanceHistory, CellValue, Workbook } from '../types';
import { toISODate } from './dates';

/**
 * Day-wise attendance.
 *
 * A register has ONE status column, so it can only show one day at a time. The dated
 * AttendanceHistory (ISO date -> student -> status) is the source of truth; the status
 * column is just the view of the selected day. Every time a register is opened, a class
 * is switched, the date is changed or midnight passes, the column is reloaded from the
 * history for that day - blank when the day has no roll call yet - so yesterday's marks
 * can never be carried into (or saved as) today.
 */

export type DayStatus = 'Present' | 'Absent' | '';
export type DaySnapshot = Record<string, DayStatus>;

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
    day[name] = classifyStatus(r[cols.status]);
    if (day[name]) any = true;
  }
  return any ? day : null;
}

/** Stores the register's marks under `date` (or removes the day when nothing is marked). */
export function recordDay(history: AttendanceHistory, wb: Workbook, date: string): AttendanceHistory {
  const day = snapshotDay(wb);
  const next = { ...history };
  if (day) next[date] = day;
  else delete next[date];
  return next;
}

/** Loads `date` from the history into the register's status column (blank for an unmarked day). */
export function hydrateDay(wb: Workbook, history: AttendanceHistory, date: string): Workbook {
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
          return { ...r, [cols.status]: word(day?.[name] ?? '') };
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

/**
 * One-time repair for data written before day-wise attendance existed: opening the app used to
 * copy the register's marks (still yesterday's) into today's history. Such a day is an exact
 * copy of the previous recorded day, and no student's "last updated" stamp falls on it (nobody
 * marked anything that day). Those entries are removed so the day opens blank again.
 * Registers without an "updated" column are left untouched: there is no evidence to go on.
 */
export function repairCarriedOverDays(history: AttendanceHistory, wb: Workbook): { history: AttendanceHistory; removed: string[] } {
  const att = inspectWorkbook(wb).attendance;
  const sheet = att ? wb.sheets.find((s) => s.name === att.name) : undefined;
  const updatedCol = att?.cols.updated;
  if (!sheet || !updatedCol) return { history, removed: [] };
  const stampedDays = new Set(
    sheet.rows.map((r) => String(r[updatedCol] ?? '').trim().slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
  );
  const days = Object.keys(history).sort();
  const removed: string[] = [];
  let previous: string | null = null;
  for (const d of days) {
    const same = previous !== null && JSON.stringify(history[d]) === JSON.stringify(history[previous]);
    if (same && !stampedDays.has(d)) removed.push(d);
    else previous = d;
  }
  if (removed.length === 0) return { history, removed };
  const next = { ...history };
  for (const d of removed) delete next[d];
  return { history: next, removed };
}
