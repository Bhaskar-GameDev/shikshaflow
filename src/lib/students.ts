import { inspectWorkbook } from '../agent/schema';
import type { AttendanceHistory, Workbook } from '../types';
import type { ReadingCheck } from './reading';

/**
 * Student identity (SF-17).
 *
 * Every attendance row carries a hidden, permanent `Student_ID`. It is assigned once and never
 * changes - not on rename, not when other students are removed, and it travels through Excel
 * export/import - so the app can tell "Ravi was renamed Ravi Kumar" from "Ravi left and a new Ravi
 * Kumar joined".
 *
 * Dated history, marks rows and reading checks are still looked up by name (every report and the
 * agent read them that way). That stays correct because names are unique within a class at every
 * entry point (manage screen, voice "add student", Excel view edit, upload), and a rename is
 * carried into every place the old name was stored.
 */

export const STUDENT_ID_COL = 'Student_ID';

export function newStudentId(): string {
  return `S${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
}

/** Gives every named attendance row an ID. Returns the same object when nothing was missing. */
export function ensureStudentIds(wb: Workbook): Workbook {
  const att = inspectWorkbook(wb).attendance;
  if (!att || !att.cols.name) return wb;
  const nameCol = att.cols.name;
  const sheet = wb.sheets.find((s) => s.name === att.name);
  if (!sheet) return wb;
  const used = new Set<string>();
  let changed = !sheet.columns.includes(STUDENT_ID_COL);
  const rows = sheet.rows.map((r) => {
    const name = String(r[nameCol] ?? '').trim();
    const id = String(r[STUDENT_ID_COL] ?? '').trim();
    if (id && !used.has(id)) {
      used.add(id);
      return r;
    }
    if (!name && !id) return r;
    changed = true;
    let fresh = newStudentId();
    while (used.has(fresh)) fresh = newStudentId();
    used.add(fresh);
    return { ...r, [STUDENT_ID_COL]: fresh };
  });
  if (!changed) return wb;
  return {
    ...wb,
    sheets: wb.sheets.map((s) =>
      s === sheet ? { ...s, columns: s.columns.includes(STUDENT_ID_COL) ? s.columns : [...s.columns, STUDENT_ID_COL], rows } : s,
    ),
  };
}

export interface Rename {
  from: string;
  to: string;
}

const same = (a: unknown, b: string): boolean => String(a ?? '').trim().toLowerCase() === b.trim().toLowerCase();

/** Renames students in every tab's student-name column (attendance, marks, any other roster tab). */
export function renameInWorkbook(wb: Workbook, renames: Rename[]): Workbook {
  const real = renames.filter((r) => r.from.trim() && r.to.trim() && r.from.trim() !== r.to.trim());
  if (real.length === 0) return wb;
  const schema = inspectWorkbook(wb);
  return {
    ...wb,
    sheets: wb.sheets.map((s) => {
      const nameCol = schema.sheets.find((x) => x.name === s.name)?.cols.name;
      if (!nameCol) return s;
      let touched = false;
      const rows = s.rows.map((r) => {
        const hit = real.find((x) => same(r[nameCol], x.from));
        if (!hit) return r;
        touched = true;
        return { ...r, [nameCol]: hit.to.trim() };
      });
      return touched ? { ...s, rows } : s;
    }),
  };
}

/** Moves every dated entry from the old name to the new one. Two-way swaps work. */
export function renameInHistory(history: AttendanceHistory, renames: Rename[]): AttendanceHistory {
  const real = renames.filter((r) => r.from.trim() && r.to.trim() && r.from.trim() !== r.to.trim());
  if (real.length === 0) return history;
  const out: AttendanceHistory = {};
  for (const [date, day] of Object.entries(history)) {
    const next: typeof day = {};
    for (const [name, st] of Object.entries(day)) {
      const hit = real.find((x) => x.from.trim() === name);
      next[hit ? hit.to.trim() : name] = st;
    }
    out[date] = next;
  }
  return out;
}

export function renameInReadingChecks(checks: ReadingCheck[], renames: Rename[]): ReadingCheck[] {
  const real = renames.filter((r) => r.from.trim() && r.to.trim() && r.from.trim() !== r.to.trim());
  if (real.length === 0) return checks;
  return checks.map((c) => {
    const hit = real.find((x) => x.from.trim() === c.student);
    return hit ? { ...c, student: hit.to.trim() } : c;
  });
}

/** Names that appear more than once (case-insensitive) in a register's attendance tab. */
export function duplicateNames(wb: Workbook): string[] {
  const att = inspectWorkbook(wb).attendance;
  const sheet = att ? wb.sheets.find((s) => s.name === att.name) : undefined;
  if (!att?.cols.name || !sheet) return [];
  const seen = new Map<string, number>();
  for (const r of sheet.rows) {
    const n = String(r[att.cols.name] ?? '').trim();
    if (n) seen.set(n.toLowerCase(), (seen.get(n.toLowerCase()) ?? 0) + 1);
  }
  return sheet.rows
    .map((r) => String(r[att.cols.name!] ?? '').trim())
    .filter((n, i, all) => n && (seen.get(n.toLowerCase()) ?? 0) > 1 && all.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i);
}
