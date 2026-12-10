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

/**
 * Hindi and Telugu column titles, mapped to the English words the matchers below look for. Without
 * this, normHeader stripped every non-Latin letter and a Hindi register was read as "unknown"
 * (SF-18). Longer phrases come first so "छात्र का नाम" is not read as just "नाम".
 */
const NATIVE_HEADER_WORDS: [RegExp, string][] = [
  [/अनुक्रमांक|क्रमांक|क्र\.?\s*सं\.?|रोल\s*(नं|नंबर)?|క్రమ\s*సంఖ్య|రోల్\s*(నం|నంబర్)?/g, ' roll '],
  [/छात्र\s*का\s*नाम|विद्यार्थी\s*का\s*नाम|विद्यार्थी|छात्र|నామం|పేరు|విద్యార్థి/g, ' name '],
  [/पिता|తండ్రి/g, ' father '],
  [/अभिभावक|संरक्षक|సంరక్షకుడు/g, ' guardian '],
  [/माता|తల్లి/g, ' mother '],
  [/उपस्थिति|हाजिरी|हाज़िरी|హాజరు/g, ' attendance '],
  [/स्थिति|స్థితి/g, ' status '],
  [/दिनांक|तारीख|తేదీ/g, ' date '],
  [/मोबाइल|फ़ोन|फोन|మొబైల్|ఫోన్/g, ' phone '],
  [/कक्षा|తరగతి/g, ' class '],
  [/भोजन|मध्याह्न|एमडीएम|భోజనం|మధ్యాహ్న/g, ' mdm '],
  [/अधिकतम|పూర్ణాంకం|గరిష్ఠ/g, ' max '],
  [/अंक|మార్కులు/g, ' marks '],
];

export function normHeader(header: string): string {
  let h = header;
  if (/[\u0900-\u097F\u0C00-\u0C7F]/.test(h)) for (const [re, word] of NATIVE_HEADER_WORDS) h = h.replace(re, word);
  return h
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
  /roll|name|max|phone|mobile|contact|class|section|date|total|grade|rank|remark|note|percent|result|status|sr_?no|^s_?no$|^id$|student_id|updated/;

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

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** The month (0-11) a tab name mentions ("Attendance_Nov", "Hajri November 2026"), or null. */
export function monthInTabName(name: string): number | null {
  for (const token of normHeader(name).split('_')) {
    const word = token.replace(/\d+$/, '');
    if (word.length < 3) continue;
    const at = MONTHS.findIndex((m) => m === word || m.slice(0, 3) === word || (word === 'sept' && m === 'september'));
    if (at >= 0) return at;
  }
  return null;
}

/**
 * Workbooks are never changed in place (every edit builds a new object), so one workbook object
 * always has one schema. The month matters too: tab ranking prefers the current month's tab.
 */
const schemaCache = new WeakMap<Workbook, { month: number; schema: WorkbookSchema }>();

/**
 * Which tab plays each role. A workbook kept month by month has several attendance tabs
 * ("Attendance_Nov", "Attendance_Dec", "Attendance"), and taking the first one in tab order sent
 * today's roll call into last month's sheet (SF-23). The tab for the current month wins, then a
 * tab with no month in its name, and a tab named for another month comes last.
 *
 * Called on every tap, commit and render, often several times, so the result is cached per
 * workbook object (see schemaCache). Callers must treat the returned schema as read-only.
 */
export function inspectWorkbook(workbook: Workbook, now: Date = new Date()): WorkbookSchema {
  const month = now.getMonth();
  const hit = schemaCache.get(workbook);
  if (hit && hit.month === month) return hit.schema;
  const sheets = workbook.sheets.map(inspectSheet);
  const rank = (s: SheetSchema): number => {
    const month = monthInTabName(s.name);
    return month === null ? 1 : month === now.getMonth() ? 0 : 2;
  };
  const first = (role: SheetRole): SheetSchema | undefined => {
    const of = sheets.filter((s) => s.role === role);
    // Array.sort is stable, so equal ranks keep their tab order.
    return of.length > 1 ? [...of].sort((a, b) => rank(a) - rank(b))[0] : of[0];
  };
  const schema: WorkbookSchema = {
    sheets,
    attendance: first('attendance'),
    mdm: first('mdm'),
    marks: first('marks'),
    diary: first('diary'),
  };
  schemaCache.set(workbook, { month, schema });
  return schema;
}

/**
 * Columns the agent and the reports depend on (student name, status, date, meal count, ...).
 * Deleting or renaming one silently breaks the tab ("No attendance tab"), so the store refuses.
 */
export function coreColumns(sheet: SheetData): string[] {
  const s = inspectSheet(sheet);
  if (s.role === 'unknown') return [];
  const c = s.cols;
  const core = [c.roll, c.name, c.status, c.date, c.mdm, c.present, c.max, c.period, c.topic].filter((x): x is string => !!x);
  // The hidden permanent student ID (src/lib/students.ts) is what keeps a student's history theirs.
  if (sheet.columns.includes('Student_ID')) core.push('Student_ID');
  return core;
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
