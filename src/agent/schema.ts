import type { SheetData, Workbook } from '../types';

/**
 * Schema inspection: the agent never assumes tab or column names. It looks at
 * whatever workbook is loaded and works out which tab plays which role, so an
 * uploaded register with "Name / Mobile / Attendance" columns routes correctly.
 */

export type SheetRole = 'attendance' | 'mdm' | 'marks' | 'diary' | 'unknown';

export interface SheetColumns {
  roll?: string;
  name?: string;
  phone?: string;
  status?: string;
  updated?: string;
  date?: string;
  classCol?: string;
  present?: string;
  mdm?: string;
  max?: string;
  period?: string;
  topic?: string;
  notes?: string;
}

export interface SheetSchema {
  name: string;
  role: SheetRole;
  columns: string[];
  rowCount: number;
  cols: SheetColumns;
  /** Marks tabs only: the per-subject mark columns. */
  subjectColumns: string[];
}

export interface WorkbookSchema {
  sheets: SheetSchema[];
  attendance?: SheetSchema;
  mdm?: SheetSchema;
  marks?: SheetSchema;
  diary?: SheetSchema;
}

export function normHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function find(columns: string[], pattern: RegExp, exclude?: RegExp): string | undefined {
  return columns.find((c) => {
    const n = normHeader(c);
    return pattern.test(n) && !(exclude && exclude.test(n));
  });
}

const NON_SUBJECT =
  /roll|name|max|phone|mobile|contact|class|section|date|total|grade|rank|remark|note|percent|result|status|sr_?no|^s_?no$|^id$|updated/;

function inspectSheet(sheet: SheetData): SheetSchema {
  const { columns } = sheet;
  const cols: SheetColumns = {
    roll: find(columns, /roll|admission|adm_no|^sr$|^sr_?no$|^s_?no$|serial/),
    name: find(columns, /name|vidyarthi|pupil/, /class|school|teacher|parent|father|mother|guardian/),
    phone: find(columns, /phone|mobile|contact/),
    status: find(columns, /status|attendance|present_absent/),
    updated: find(columns, /updated|timestamp|modified/),
    date: find(columns, /date|dinank|tareekh/, /updated/),
    classCol: find(columns, /class|section|kaksha/),
    present: find(columns, /present/, /absent/),
    mdm: find(columns, /mdm|meal/),
    max: find(columns, /max/),
    period: find(columns, /period/),
    topic: find(columns, /topic|lesson|chapter|covered/),
    notes: find(columns, /note|remark|comment/),
  };
  const sheetName = normHeader(sheet.name);

  let role: SheetRole = 'unknown';
  if (cols.mdm) role = 'mdm';
  else if (cols.topic || (cols.period && cols.date)) role = 'diary';
  else if (cols.name && (cols.max || /mark|pmr|score|result|exam|test/.test(sheetName))) role = 'marks';
  else if (cols.name && cols.status) role = 'attendance';
  else if (/attend|hajri|haziri|register/.test(sheetName) && cols.name) role = 'attendance';

  const subjectColumns =
    role === 'marks' ? columns.filter((c) => !NON_SUBJECT.test(normHeader(c))) : [];

  return { name: sheet.name, role, columns, rowCount: sheet.rows.length, cols, subjectColumns };
}

export function inspectWorkbook(workbook: Workbook): WorkbookSchema {
  const sheets = workbook.sheets.map(inspectSheet);
  const first = (role: SheetRole): SheetSchema | undefined => sheets.find((s) => s.role === role);
  return {
    sheets,
    attendance: first('attendance'),
    mdm: first('mdm'),
    marks: first('marks'),
    diary: first('diary'),
  };
}

/**
 * Columns the agent and the reports depend on (student name, status, date, meal count, ...).
 * Deleting or renaming one silently breaks the tab ("No attendance tab"), so the store refuses.
 */
export function coreColumns(sheet: SheetData): string[] {
  const s = inspectSheet(sheet);
  if (s.role === 'unknown') return [];
  const c = s.cols;
  return [c.roll, c.name, c.status, c.date, c.mdm, c.present, c.max, c.period, c.topic].filter((x): x is string => !!x);
}

export const ROLE_LABEL: Record<SheetRole, string> = {
  attendance: 'Attendance register',
  mdm: 'Mid-Day Meal log',
  marks: 'Marks / PMR',
  diary: "Teacher's daily diary",
  unknown: 'Reference tab (read-only for the agent)',
};

/** Best-effort class label for an uploaded workbook: a Class column first, then the file name. */
export function detectClassLabel(workbook: Pick<Workbook, 'sheets'>, fileName: string): string {
  for (const sheet of workbook.sheets) {
    const col = sheet.columns.find((c) => /^(class|section|kaksha)/.test(normHeader(c)));
    if (!col) continue;
    for (const row of sheet.rows) {
      const v = row[col];
      if (v !== null && String(v).trim() !== '') return String(v).trim().replace(/^class\s*/i, '');
    }
  }
  const m = /(\d{1,2})\s*[-_ ]?\s*([A-H])(?![a-z])/i.exec(fileName.replace(/\.[^.]+$/, ''));
  return m ? `${m[1]}${m[2].toUpperCase()}` : '';
}
