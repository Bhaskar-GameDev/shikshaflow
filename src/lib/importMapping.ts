import { inspectWorkbook } from '../agent/schema';
import type { Row, SheetData, Workbook } from '../types';

/**
 * Column mapping for an opened register (the rest of SF-18).
 *
 * A school's own file calls its columns whatever it likes ("Sr", "Pupil", "Father Mobile", "नाम").
 * The header matcher guesses well, but a wrong guess used to be silent, and the screens that manage
 * students expect ShikshaFlow's own column names. So the import dialog shows which column it took
 * for each field, lets the teacher change it, and the student-list tab is saved with the standard
 * names. Every other column and tab is kept exactly as it is in the file.
 */

export type StudentField = 'name' | 'roll' | 'phone' | 'status';

export const STUDENT_FIELDS: { key: StudentField; column: string; label: string; required: boolean }[] = [
  { key: 'name', column: 'Student_Name', label: 'Student name', required: true },
  { key: 'roll', column: 'Roll_No', label: 'Roll number', required: false },
  { key: 'phone', column: 'Parent_Phone', label: 'Parent phone', required: false },
  { key: 'status', column: 'Status', label: 'Present / Absent', required: false },
];

export interface ColumnMapping {
  /** The tab that holds the student list. */
  sheet: string;
  /** Field -> the file's column for it; '' when the file has no such column. */
  columns: Record<StudentField, string>;
}

function guessFor(sheet: SheetData): Record<StudentField, string> {
  const cols = inspectWorkbook({ fileName: '', classLabel: '', isDemo: false, sheets: [sheet] }).sheets[0].cols;
  return { name: cols.name ?? '', roll: cols.roll ?? '', phone: cols.phone ?? '', status: cols.status ?? '' };
}

/** The tab most likely to be the student list, with the app's guess for each field. */
export function suggestMapping(workbook: Pick<Workbook, 'sheets'>): ColumnMapping | null {
  if (workbook.sheets.length === 0) return null;
  const schema = inspectWorkbook({ fileName: '', classLabel: '', isDemo: false, sheets: workbook.sheets });
  const sheet =
    workbook.sheets.find((s) => s.name === schema.attendance?.name) ??
    // No tab was recognised as attendance: take a tab that at least has a name column, else the longest one.
    workbook.sheets.find((s) => schema.sheets.find((x) => x.name === s.name)?.role === 'unknown' && guessFor(s).name !== '') ??
    [...workbook.sheets].sort((a, b) => b.rows.length - a.rows.length)[0];
  return { sheet: sheet.name, columns: guessFor(sheet) };
}

/** Mapping for another tab chosen by the teacher. */
export function mappingForSheet(workbook: Pick<Workbook, 'sheets'>, sheetName: string): ColumnMapping | null {
  const sheet = workbook.sheets.find((s) => s.name === sheetName);
  return sheet ? { sheet: sheet.name, columns: guessFor(sheet) } : null;
}

/** Why this mapping cannot be used, or null when it can. */
export function mappingProblem(mapping: ColumnMapping): string | null {
  if (!mapping.columns.name) return 'Choose the column that holds the student names.';
  const used = Object.values(mapping.columns).filter(Boolean);
  const twice = used.find((c, i) => used.indexOf(c) !== i);
  return twice ? `“${twice}” is chosen for two things. Each one needs its own column.` : null;
}

/** True when the teacher should look at the mapping: something was not found, or will be renamed. */
export function mappingNeedsReview(workbook: Pick<Workbook, 'sheets'>, mapping: ColumnMapping): boolean {
  const schema = inspectWorkbook({ fileName: '', classLabel: '', isDemo: false, sheets: workbook.sheets });
  if (schema.attendance?.name !== mapping.sheet) return true;
  return STUDENT_FIELDS.some((f) => mapping.columns[f.key] !== f.column && (f.required || mapping.columns[f.key] !== ''));
}

function renameColumn(sheet: SheetData, from: string, to: string): SheetData {
  if (from === to) return sheet;
  return {
    ...sheet,
    columns: sheet.columns.map((c) => (c === from ? to : c)),
    rows: sheet.rows.map((r) => {
      const next: Row = {};
      for (const [k, v] of Object.entries(r)) next[k === from ? to : k] = v;
      return next;
    }),
  };
}

function freeName(sheet: SheetData, wanted: string): string {
  let name = wanted;
  for (let n = 2; sheet.columns.includes(name); n++) name = `${wanted}_${n}`;
  return name;
}

function standardise(sheet: SheetData, columns: Partial<Record<StudentField, string>>): SheetData {
  let out = sheet;
  for (const f of STUDENT_FIELDS) {
    const from = columns[f.key];
    if (!from || from === f.column || !out.columns.includes(from)) continue;
    // A different column already has the standard name: it keeps its data under another name.
    if (out.columns.includes(f.column)) out = renameColumn(out, f.column, freeName(out, `${f.column}_in_file`));
    out = renameColumn(out, from, f.column);
  }
  return out;
}

/**
 * The workbook with the student-list tab's columns renamed to the standard names and the columns
 * the app needs added when the file has none (roll numbers 01, 02, … in file order; blank phone
 * and status). A marks tab's name / roll columns are renamed the same way so the two tabs line up.
 */
export function applyMapping(workbook: Workbook, mapping: ColumnMapping): Workbook {
  const schema = inspectWorkbook(workbook);
  const sheets = workbook.sheets.map((sheet) => {
    if (sheet.name !== mapping.sheet) {
      const s = schema.sheets.find((x) => x.name === sheet.name);
      return s?.role === 'marks' ? standardise(sheet, { name: s.cols.name, roll: s.cols.roll }) : sheet;
    }
    let out = standardise(sheet, mapping.columns);
    // A field the teacher set to "not in this file" must not be filled from a column that only
    // happens to carry the standard name.
    for (const f of STUDENT_FIELDS) {
      if (mapping.columns[f.key] === '' && out.columns.includes(f.column)) out = renameColumn(out, f.column, freeName(out, `${f.column}_in_file`));
    }
    const width = Math.max(2, String(out.rows.length).length);
    const add = (column: string, value: (i: number) => string): void => {
      if (out.columns.includes(column)) return;
      out = { ...out, columns: [...out.columns, column], rows: out.rows.map((r, i) => ({ ...r, [column]: value(i) })) };
    };
    if (!out.columns.includes('Roll_No')) {
      out = { ...out, columns: ['Roll_No', ...out.columns], rows: out.rows.map((r, i) => ({ Roll_No: String(i + 1).padStart(width, '0'), ...r })) };
    }
    add('Parent_Phone', () => '');
    add('Status', () => '');
    add('Last_Updated', () => '');
    return out;
  });
  return { ...workbook, sheets };
}
