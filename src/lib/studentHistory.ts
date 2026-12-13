import { inspectWorkbook } from '../agent/schema';
import type { AttendanceHistory, CellValue, FormerStudent, StoredHistory, Workbook } from '../types';
import { STUDENT_ID_COL } from './students';

/**
 * Attendance history by student identity.
 *
 * The dated history is saved under each student's permanent Student_ID, not their name:
 * - a rename changes nothing in the history (it used to be rewritten on the phone that renamed, and
 *   a second phone that had not seen the rename uploaded its day under the old name);
 * - a new student who takes a former student's name starts with no history;
 * - a student who leaves keeps their days, and `workbook.left` remembers whose they are.
 *
 * Reports, the needs-attention list and the agent still read by name: `historyByName` gives them
 * the history of the students in the register today.
 */

type Day = Record<string, 'Present' | 'Absent' | ''>;

export interface RosterStudent {
  /** The key this student's days are stored under: the Student_ID, or the name for a row not yet given one. */
  key: string;
  name: string;
  roll: CellValue;
}

/** Marks a plain date -> key -> status object as keyed by student ID. */
export function asStored(history: Record<string, Day>): StoredHistory {
  return history as StoredHistory;
}

export function rosterOf(wb: Workbook): RosterStudent[] {
  const att = inspectWorkbook(wb).attendance;
  const sheet = att ? wb.sheets.find((s) => s.name === att.name) : undefined;
  if (!att?.cols.name || !sheet) return [];
  const nameCol = att.cols.name;
  const rollCol = att.cols.roll;
  const out: RosterStudent[] = [];
  for (const r of sheet.rows) {
    const name = String(r[nameCol] ?? '').trim();
    if (!name) continue;
    out.push({ key: String(r[STUDENT_ID_COL] ?? '').trim() || name, name, roll: rollCol ? (r[rollCol] ?? null) : null });
  }
  return out;
}

/** The history of the students in the register today, by name. */
export function historyByName(history: StoredHistory, wb: Workbook, includeFormer = false): AttendanceHistory {
  const roster = rosterOf(wb);
  if (includeFormer) {
    for (const [key, student] of Object.entries(wb.left ?? {})) {
      const name = roster.some((s) => s.name === student.name) ? `${student.name} (former student ${key})` : student.name;
      roster.push({ key, name, roll: student.roll ?? null });
    }
  }
  const out: AttendanceHistory = {};
  for (const [date, day] of Object.entries(history)) {
    const named: Day = {};
    for (const s of roster) {
      const st = day[s.key];
      if (st !== undefined) named[s.name] = st;
    }
    out[date] = named;
  }
  return out;
}

/** A stable ID for a name that has days in an old, name-keyed history but is not in the register. */
export function formerStudentId(name: string): string {
  let h = 2166136261;
  for (const ch of name.trim().toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return `X${h.toString(36).toUpperCase()}${name.trim().length.toString(36).toUpperCase()}`;
}

/**
 * Brings a history from an older version, another phone or an Excel file onto Student_IDs.
 * A key that is a current student's name becomes that student's ID. A key that is neither a
 * current nor a former student's ID is the name of someone who has left: it gets an ID of its own
 * and an entry in `workbook.left`, so a later student with that name cannot inherit the days.
 * Safe to run again on its own result.
 */
export function historyToIds(history: Record<string, Day>, wb: Workbook): { history: StoredHistory; workbook: Workbook } {
  const roster = rosterOf(wb);
  const ids = new Set(roster.map((s) => s.key));
  const byName = new Map(roster.map((s) => [s.name.toLowerCase(), s.key]));
  const left: Record<string, FormerStudent> = { ...(wb.left ?? {}) };
  let leftChanged = false;
  let changed = false;
  const out: Record<string, Day> = {};
  for (const [date, day] of Object.entries(history)) {
    const next: Day = {};
    const fromName: [string, Day[string]][] = [];
    for (const [key, st] of Object.entries(day)) {
      if (ids.has(key) || left[key]) next[key] = st;
      else fromName.push([key, st]);
    }
    for (const [name, st] of fromName) {
      changed = true;
      let id = byName.get(name.trim().toLowerCase());
      if (!id) {
        id = formerStudentId(name);
        if (!left[id]) {
          left[id] = { name: name.trim() };
          leftChanged = true;
        }
      }
      // A mark already stored under the ID is the newer one; an empty one is filled from the name.
      if (!next[id]) next[id] = st;
    }
    out[date] = next;
  }
  return {
    history: changed ? asStored(out) : asStored(history),
    workbook: leftChanged ? { ...wb, left } : wb,
  };
}

/**
 * Keeps `workbook.left` in step with the register: a student who was in `before` and is gone is
 * remembered by name (only when `hasDays` says they have attendance to remember); one who is back
 * (an undo) is forgotten again. Returns the same object when nothing changed.
 */
export function trackLeft(wb: Workbook, before: RosterStudent[] | undefined, hasDays: (key: string) => boolean = () => true): Workbook {
  const now = rosterOf(wb);
  const here = new Set(now.map((s) => s.key));
  const left = { ...(wb.left ?? {}) };
  let changed = false;
  for (const key of Object.keys(left)) {
    if (here.has(key)) {
      delete left[key];
      changed = true;
    }
  }
  for (const s of before ?? []) {
    // A row that had no ID yet was keyed by its name; that is not an identity worth remembering.
    if (here.has(s.key) || left[s.key] || s.key === s.name || !hasDays(s.key)) continue;
    left[s.key] = s.roll === null || s.roll === '' ? { name: s.name } : { name: s.name, roll: s.roll };
    changed = true;
  }
  if (!changed) return wb;
  if (Object.keys(left).length === 0) {
    const { left: _none, ...rest } = wb;
    return rest;
  }
  return { ...wb, left };
}

export interface HistoryPerson {
  name: string;
  roll: CellValue;
  left: boolean;
}

/** Everyone a stored history can mention: the register's students and those who have left. */
export function historyPeople(wb: Workbook): Map<string, HistoryPerson> {
  const out = new Map<string, HistoryPerson>();
  for (const [key, p] of Object.entries(wb.left ?? {})) out.set(key, { name: p.name, roll: p.roll ?? null, left: true });
  for (const s of rosterOf(wb)) out.set(s.key, { name: s.name, roll: s.roll, left: false });
  return out;
}

/** Adds former students (from the previous register, or named in an Excel backup) to `workbook.left`. */
export function withLeft(wb: Workbook, extra: Record<string, FormerStudent> | undefined): Workbook {
  if (!extra) return wb;
  const here = new Set(rosterOf(wb).map((s) => s.key));
  const left = { ...(wb.left ?? {}) };
  let changed = false;
  for (const [key, p] of Object.entries(extra)) {
    if (here.has(key) || left[key] || !p?.name) continue;
    left[key] = p;
    changed = true;
  }
  return changed ? { ...wb, left } : wb;
}

/**
 * A register opened from a plain Excel file has no Student_IDs. Where it replaces a class that is
 * already here, each student with the same name keeps the ID (and so the history) they had.
 */
export function adoptStudentIds(wb: Workbook, existing: Workbook): Workbook {
  const att = inspectWorkbook(wb).attendance;
  const sheet = att ? wb.sheets.find((s) => s.name === att.name) : undefined;
  if (!att?.cols.name || !sheet) return wb;
  const nameCol = att.cols.name;
  const known = new Map(rosterOf(existing).filter((s) => s.key !== s.name).map((s) => [s.name.toLowerCase(), s.key]));
  const used = new Set(sheet.rows.map((r) => String(r[STUDENT_ID_COL] ?? '').trim()).filter(Boolean));
  let changed = false;
  const rows = sheet.rows.map((r) => {
    if (String(r[STUDENT_ID_COL] ?? '').trim()) return r;
    const id = known.get(String(r[nameCol] ?? '').trim().toLowerCase());
    if (!id || used.has(id)) return r;
    used.add(id);
    changed = true;
    return { ...r, [STUDENT_ID_COL]: id };
  });
  if (!changed) return wb;
  return {
    ...wb,
    sheets: wb.sheets.map((s) => (s === sheet ? { ...s, columns: s.columns.includes(STUDENT_ID_COL) ? s.columns : [...s.columns, STUDENT_ID_COL], rows } : s)),
  };
}

/**
 * Moves a history written against one copy of a register onto another copy's IDs. Two phones that
 * each gave the same student an ID before either had the other's copy agree on the name, so a key
 * the target register does not know is matched by the name it has in the source register.
 */
export function rekeyHistory(history: StoredHistory, from: Workbook, to: Workbook): StoredHistory {
  const target = historyPeople(to);
  const nameOf = new Map(rosterOf(from).map((s) => [s.key, s.name.toLowerCase()]));
  const keyOf = new Map(rosterOf(to).map((s) => [s.name.toLowerCase(), s.key]));
  let changed = false;
  const out: Record<string, Day> = {};
  for (const [date, day] of Object.entries(history)) {
    const next: Day = {};
    for (const [key, st] of Object.entries(day)) {
      const name = target.has(key) ? undefined : nameOf.get(key);
      const moved = name === undefined ? undefined : keyOf.get(name);
      if (moved && moved !== key) {
        changed = true;
        if (!next[moved]) next[moved] = st;
      } else next[key] = st;
    }
    out[date] = next;
  }
  return changed ? asStored(out) : history;
}
