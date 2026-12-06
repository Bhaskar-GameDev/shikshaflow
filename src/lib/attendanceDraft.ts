import { buildPlan } from '../agent/planner';
import { inspectWorkbook } from '../agent/schema';
import { emptyIntent, type Mutation, type Plan } from '../agent/types';
import { cellKey, type CellValue, type SmsLangSetting, type Workbook } from '../types';
import { normalizeDateCell, toTimestamp } from './dates';
import { classifyStatus, type DayStatus } from './dayAttendance';

/**
 * Manual attendance as a draft.
 *
 * Tapping Present / Absent never touches the register. Taps collect in a draft that belongs
 * to one class and one register date; the teacher reviews it and saves once. A draft made
 * for another class or date is ignored, so it can never be applied to the wrong register.
 */

export interface AttendanceDraft {
  classLabel: string;
  date: string;
  /** Row index in the attendance tab -> the student's name when tapped (guards against a shifted row) and the new mark. */
  marks: Record<number, { name: string; status: 'Present' | 'Absent' }>;
}

export function emptyDraft(classLabel: string, date: string): AttendanceDraft {
  return { classLabel, date, marks: {} };
}

/** The draft, only if it belongs to the class and date on screen. */
export function draftInScope(draft: AttendanceDraft | null, classLabel: string, date: string): AttendanceDraft | null {
  return draft && draft.classLabel === classLabel && draft.date === date ? draft : null;
}

export interface DraftRow {
  rowIndex: number;
  name: string;
  roll: string;
  /** Extra detail shown when two students share a name (roll number, parent's phone ending). */
  detail: string;
  /** What the register holds for this day. */
  saved: DayStatus;
  /** What it will hold after saving the draft. */
  status: DayStatus;
  /** True when the draft changes this student. */
  changed: boolean;
}

interface AttCols {
  sheet: string;
  name: string;
  status: string;
  roll?: string;
  phone?: string;
  updated?: string;
}

function attendanceCols(wb: Workbook): AttCols | null {
  const att = inspectWorkbook(wb).attendance;
  if (!att || !att.cols.name || !att.cols.status) return null;
  return { sheet: att.name, name: att.cols.name, status: att.cols.status, roll: att.cols.roll, phone: att.cols.phone, updated: att.cols.updated };
}

/** Every student with the saved mark, the draft mark and whether they differ. */
export function draftRows(wb: Workbook, draft: AttendanceDraft | null): DraftRow[] {
  const cols = attendanceCols(wb);
  const sheet = cols ? wb.sheets.find((s) => s.name === cols.sheet) : undefined;
  if (!cols || !sheet) return [];
  const rows = sheet.rows
    .map((r, rowIndex) => ({
      rowIndex,
      name: String(r[cols.name] ?? '').trim(),
      roll: cols.roll ? String(r[cols.roll] ?? '').trim() : '',
      phone: cols.phone ? String(r[cols.phone] ?? '').replace(/\D/g, '') : '',
      saved: classifyStatus(r[cols.status]),
    }))
    .filter((r) => r.name !== '');
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.name.toLowerCase(), (count.get(r.name.toLowerCase()) ?? 0) + 1);
  return rows.map((r) => {
    const mark = draft?.marks[r.rowIndex];
    const drafted = mark && mark.name === r.name ? mark.status : null;
    const status: DayStatus = drafted ?? r.saved;
    const duplicate = (count.get(r.name.toLowerCase()) ?? 0) > 1;
    const detail = [r.roll ? `Roll ${r.roll}` : '', duplicate && r.phone ? `phone ••${r.phone.slice(-4)}` : ''].filter(Boolean).join(' · ');
    return { rowIndex: r.rowIndex, name: r.name, roll: r.roll, detail, saved: r.saved, status, changed: drafted !== null && drafted !== r.saved };
  });
}

/** Sets one student's mark in the draft. Choosing the saved mark again removes the draft entry. */
export function setDraftMark(wb: Workbook, draft: AttendanceDraft, rowIndex: number, status: 'Present' | 'Absent'): AttendanceDraft {
  const row = draftRows(wb, null).find((r) => r.rowIndex === rowIndex);
  if (!row) return draft;
  const marks = { ...draft.marks };
  if (row.saved === status) delete marks[rowIndex];
  else marks[rowIndex] = { name: row.name, status };
  return { ...draft, marks };
}

/** "Mark the rest present": every student with no mark (saved or drafted) becomes Present in the draft. */
export function markRestPresent(wb: Workbook, draft: AttendanceDraft): AttendanceDraft {
  const marks = { ...draft.marks };
  for (const r of draftRows(wb, draft)) if (r.status === '') marks[r.rowIndex] = { name: r.name, status: 'Present' };
  return { ...draft, marks };
}

export function draftChangeCount(wb: Workbook, draft: AttendanceDraft | null): number {
  return draftRows(wb, draft).filter((r) => r.changed).length;
}

export interface DraftReview {
  classLabel: string;
  date: string;
  roster: number;
  /** Students who will be absent after saving (all of them, not only the changed ones). */
  absent: DraftRow[];
  /** Students the draft newly marks present. */
  newlyPresent: DraftRow[];
  /** Students whose saved mark the draft overrides (e.g. Absent -> Present). */
  corrected: DraftRow[];
  present: number;
  unmarked: DraftRow[];
  changes: DraftRow[];
}

export function reviewDraft(wb: Workbook, draft: AttendanceDraft): DraftReview {
  const rows = draftRows(wb, draft);
  const changes = rows.filter((r) => r.changed);
  return {
    classLabel: draft.classLabel,
    date: draft.date,
    roster: rows.length,
    absent: rows.filter((r) => r.status === 'Absent'),
    newlyPresent: changes.filter((r) => r.status === 'Present' && r.saved === ''),
    corrected: changes.filter((r) => r.saved !== ''),
    present: rows.filter((r) => r.status === 'Present').length,
    unmarked: rows.filter((r) => r.status === ''),
    changes,
  };
}

function statusWord(wb: Workbook, cols: AttCols, status: 'Present' | 'Absent'): string {
  const sheet = wb.sheets.find((s) => s.name === cols.sheet);
  const values = (sheet?.rows ?? []).map((r) => String(r[cols.status] ?? '').trim()).filter(Boolean);
  return values.length > 0 && values.every((v) => /^[pa]$/i.test(v)) ? status[0] : status;
}

/** A plan that records only a meal count for the register date (0 is a real value, not "empty"). */
export function mealsPlan(wb: Workbook, meals: number, at: Date, smsLang: SmsLangSetting = 'auto', enteredAt: Date = at): Plan {
  return buildPlan(
    { intent: { ...emptyIntent('en'), mdmCount: meals }, resolutions: {}, smsEdits: {} },
    wb,
    { now: at, smsLang, enteredAt },
  );
}

/**
 * Turns a draft (and optionally a meal count) into one plan for the existing commit path,
 * so it is written once, logged, and reversible with Undo. Returns null when nothing changes.
 */
export function draftPlan(wb: Workbook, draft: AttendanceDraft, at: Date, meals: number | null = null, enteredAt: Date = at): Plan | null {
  const cols = attendanceCols(wb);
  if (!cols) return null;
  const review = reviewDraft(wb, draft);
  // `at` is the register date; the stamp is the real time of entry, so a back-filled day is not
  // shown as if it had been entered on that day.
  const stamp = toTimestamp(enteredAt);
  const sheet = wb.sheets.find((s) => s.name === cols.sheet)!;
  const mutations: Mutation[] = [];
  const cell = (rowIndex: number, label: string, column: string, newValue: CellValue, derived: boolean): void => {
    const oldValue = sheet.rows[rowIndex][column] ?? null;
    mutations.push({ id: cellKey(cols.sheet, rowIndex, column), sheet: cols.sheet, rowIndex, isNewRow: false, rowLabel: label, column, oldValue, newValue, derived });
  };
  for (const r of review.changes) {
    const label = r.roll ? `Roll ${r.roll} · ${r.name}` : r.name;
    cell(r.rowIndex, label, cols.status, statusWord(wb, cols, r.status as 'Present' | 'Absent'), false);
    if (cols.updated) cell(r.rowIndex, label, cols.updated, stamp, true);
  }
  let warnings: Plan['warnings'] = [];
  if (meals !== null) {
    // Plan the meal row against the register as it will be after the attendance changes.
    const after: Workbook = {
      ...wb,
      sheets: wb.sheets.map((s) =>
        s.name === cols.sheet ? { ...s, rows: s.rows.map((row, i) => (review.changes.some((c) => c.rowIndex === i) ? { ...row, [cols.status]: review.changes.find((c) => c.rowIndex === i)!.status } : row)) } : s,
      ),
    };
    const mp = mealsPlan(after, meals, at, 'auto', enteredAt);
    mutations.push(...mp.mutations);
    warnings = mp.warnings.filter((w) => w.tone !== 'info');
  }
  if (mutations.length === 0) return null;
  const tabs = [...new Set(mutations.map((m) => m.sheet))];
  const absentNames = review.absent.map((r) => r.name);
  const headline = `Attendance: ${review.present} present, ${review.absent.length} absent${meals !== null ? ` · ${meals} meals` : ''}`;
  return {
    mutations,
    ambiguities: [],
    warnings,
    smsDrafts: [],
    routedTabs: tabs,
    blockers: 0,
    headline,
    spokenSummary: headline,
    stats: { attendance: true, roster: review.roster, present: review.present, absent: review.absent.length, absentNames, mdm: meals },
  };
}

/** What the home screen says about attendance for the day on screen. */
export interface AttendanceState {
  roster: number;
  present: number;
  absent: number;
  unmarked: number;
  state: 'no-students' | 'not-started' | 'partial' | 'done';
}

export function attendanceState(wb: Workbook): AttendanceState {
  const rows = draftRows(wb, null);
  const present = rows.filter((r) => r.saved === 'Present').length;
  const absent = rows.filter((r) => r.saved === 'Absent').length;
  const unmarked = rows.length - present - absent;
  const state = rows.length === 0 ? 'no-students' : present + absent === 0 ? 'not-started' : unmarked > 0 ? 'partial' : 'done';
  return { roster: rows.length, present, absent, unmarked, state };
}

/** Meal count recorded for a date: null means not entered; 0 is a recorded zero. */
export function mealsRecorded(wb: Workbook, date: string): number | null {
  const mdm = inspectWorkbook(wb).mdm;
  const sheet = mdm ? wb.sheets.find((s) => s.name === mdm.name) : undefined;
  if (!mdm || !sheet || !mdm.cols.mdm || !mdm.cols.date) return null;
  const row = sheet.rows.find((r) => normalizeDateCell(r[mdm.cols.date!] ?? null) === date);
  const v = row?.[mdm.cols.mdm];
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** True when the register has a mid-day meal tab at all. */
export function hasMealsTab(wb: Workbook): boolean {
  return !!inspectWorkbook(wb).mdm?.cols.mdm;
}
