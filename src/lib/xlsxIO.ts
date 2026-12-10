import * as XLSX from 'xlsx';
import { csvSafe } from './csv';
import { detectClassLabel, normHeader } from '../agent/schema';
import { normalizeDateCell, toISODate } from './dates';
import { SMS_TAB, type CellValue, type FormerStudent, type Row, type SheetData, type SmsItem, type StoredHistory, type Workbook } from '../types';
import { historyPeople, type HistoryPerson } from './studentHistory';

/** Real .xlsx in, real .xlsx / .csv out (SheetJS). Everything stays in the browser. */

/** Tabs ShikshaFlow adds to its own export; on import they are read back, not shown as register tabs. */
export const HISTORY_TAB = 'Attendance_History';
export const INFO_TAB = 'ShikshaFlow_Info';
/** Version of the exported file layout (history + info tabs). */
export const FILE_FORMAT = 1;

function toCell(v: unknown): CellValue {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : toISODate(v);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const s = String(v).trim();
  if (s === '') return null;
  // Plain numbers become numbers (marks, counts) - but not codes: a leading zero ("01", "098...")
  // or a 10+ digit run (phone numbers) stays text, exactly as typed (SF-18).
  if (/^-?\d+(\.\d+)?$/.test(s) && !/^-?0\d/.test(s) && s.replace(/\D/g, '').length < 10) return Number(s);
  return s;
}

/** Excel date serial -> YYYY-MM-DD, in UTC so the phone's time zone can never shift the day (SF-35). */
function serialToISO(serial: number): string | null {
  return normalizeDateCell(Math.floor(serial + 1e-6));
}

/**
 * Fixes cell types before reading: date-formatted numbers become ISO dates (no local-time
 * conversion), and numbers shown with leading zeros ("01" roll numbers) keep their shown text.
 */
function normaliseCells(ws: XLSX.WorkSheet): void {
  for (const addr of Object.keys(ws)) {
    if (addr.startsWith('!')) continue;
    const c = ws[addr] as XLSX.CellObject;
    if (c.t !== 'n' || typeof c.v !== 'number') continue;
    if (c.z && XLSX.SSF.is_date(String(c.z))) {
      const iso = serialToISO(c.v);
      if (iso) {
        Object.assign(c, { t: 's', v: iso, w: iso });
        delete c.z; // otherwise SheetJS still treats the (now text) cell as a date
      }
    } else if (typeof c.w === 'string' && /^0\d+$/.test(c.w.trim())) {
      Object.assign(c, { t: 's', v: c.w.trim() });
    }
  }
}

/** Header words a register's column row is likely to contain (English, Hindi and Telugu via normHeader). */
const HEADER_HINT =
  /name|roll|status|attend|date|phone|mobile|contact|mdm|meal|mark|class|section|sr_?no|^s_?no$|serial|admission|total|max|topic|period|present|absent|father|mother|parent|subject|maths|science|english|hindi|telugu|gender|dob/;

/**
 * The header is the row (among the first ten) that looks most like column titles - not simply the
 * first non-empty row, which in real registers is often a school name or "Attendance Register
 * 2026-27" title (SF-18).
 */
function pickHeaderRow(grid: unknown[][]): number {
  let best = -1;
  let bestScore = 0;
  let firstNonEmpty = -1;
  let seen = 0;
  for (let i = 0; i < grid.length && seen < 10; i++) {
    const row = grid[i];
    if (!Array.isArray(row)) continue;
    const cells = row.filter((c) => c !== null && String(c).trim() !== '');
    if (cells.length === 0) continue;
    seen++;
    if (firstNonEmpty < 0) firstNonEmpty = i;
    if (cells.length < 2) continue;
    const score = cells.filter((c) => typeof c === 'string' && HEADER_HINT.test(normHeader(c))).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best >= 0 ? best : firstNonEmpty;
}

function uniqueHeaders(raw: unknown[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    const base = String(h ?? '').trim() || `Column_${i + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

function readSheet(name: string, ws: XLSX.WorkSheet): SheetData | null {
  normaliseCells(ws);
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
  // ShikshaFlow's own tabs have a fixed layout: their header is always the first row.
  const own = name === HISTORY_TAB || name === INFO_TAB;
  const headerIndex = own ? grid.findIndex((r) => Array.isArray(r) && r.some((c) => c !== null && String(c).trim() !== '')) : pickHeaderRow(grid);
  if (headerIndex < 0) return null;
  const header = grid[headerIndex];
  let width = header.length;
  while (width > 0 && (header[width - 1] === null || String(header[width - 1]).trim() === '')) width--;
  if (width === 0) return null;
  const columns = uniqueHeaders(header.slice(0, width));
  const rows: Row[] = [];
  for (const line of grid.slice(headerIndex + 1)) {
    const row: Row = {};
    let hasValue = false;
    columns.forEach((c, i) => {
      const value = toCell(line[i]);
      row[c] = value;
      if (value !== null) hasValue = true;
    });
    if (hasValue) rows.push(row);
  }
  return { name, columns, rows };
}

export interface ParsedUpload {
  workbook: Workbook;
  /**
   * Day-wise attendance from a ShikshaFlow export (null for any other file): date -> student ->
   * status, where the student is the Student_ID when the file has one for that line and the name
   * otherwise. `historyToIds` puts it onto the register's IDs.
   */
  history: UploadedHistory | null;
  /** Who each ID in `history` is (the file names them, including students who have left). */
  historyNames: Record<string, FormerStudent>;
  /** The class the file was exported from, when it says so. */
  exportedClass: string | null;
}

export type UploadedHistory = Record<string, Record<string, 'Present' | 'Absent' | ''>>;

function readHistory(sheet: SheetData | null): { history: UploadedHistory; names: Record<string, FormerStudent> } | null {
  if (!sheet) return null;
  const col = (re: RegExp) => sheet.columns.find((c) => re.test(normHeader(c)));
  const dateCol = col(/^date$/);
  const nameCol = col(/name/);
  const statusCol = col(/status/);
  if (!dateCol || !nameCol || !statusCol) return null;
  const idCol = col(/^student_?id$/);
  const rollCol = col(/roll/);
  const history: UploadedHistory = {};
  const names: Record<string, FormerStudent> = {};
  for (const r of sheet.rows) {
    const date = normalizeDateCell(r[dateCol] ?? null);
    const name = String(r[nameCol] ?? '').trim();
    const st = String(r[statusCol] ?? '').trim();
    if (!date || !name) continue;
    const status = st === 'Present' || st === 'Absent' ? st : '';
    const id = idCol ? String(r[idCol] ?? '').trim() : '';
    (history[date] ??= {})[id || name] = status;
    if (id) names[id] = rollCol && r[rollCol] !== null && r[rollCol] !== '' ? { name, roll: r[rollCol] } : { name };
  }
  return { history, names };
}

function readInfo(sheet: SheetData | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!sheet || sheet.columns.length < 2) return out;
  const [k, v] = sheet.columns;
  for (const r of sheet.rows) if (r[k] !== null && r[k] !== undefined) out[String(r[k])] = String(r[v] ?? '');
  return out;
}

/** Parses an uploaded workbook (.xlsx, .xls or .csv). Each tab's header row is detected (see pickHeaderRow). */
export async function parseWorkbookFile(file: File): Promise<ParsedUpload> {
  const buffer = await file.arrayBuffer();
  const isText = /\.(csv|txt|tsv)$/i.test(file.name);
  // CSV is read as text: SheetJS would otherwise read "05/12/2026" US-style (12 May) and turn
  // roll "01" into 1. toCell turns plain numbers back into numbers.
  const book = isText
    ? XLSX.read(new TextDecoder('utf-8').decode(buffer), { type: 'string', raw: true })
    : XLSX.read(buffer, { type: 'array', cellDates: false, cellNF: true });
  const sheets: SheetData[] = [];
  let historySheet: SheetData | null = null;
  let infoSheet: SheetData | null = null;
  for (const name of book.SheetNames) {
    if (name === SMS_TAB.replace(' ', '_')) continue;
    const sheet = readSheet(name, book.Sheets[name]);
    if (!sheet) continue;
    if (name === HISTORY_TAB) historySheet = sheet;
    else if (name === INFO_TAB) infoSheet = sheet;
    else sheets.push(sheet);
  }
  if (sheets.length === 0) throw new Error('This file has no tabs with a header row.');
  const info = readInfo(infoSheet);
  const exportedClass = info.Class?.trim() || null;
  const uploaded = readHistory(historySheet);
  return {
    workbook: { fileName: file.name, classLabel: exportedClass ?? detectClassLabel({ sheets }, file.name), isDemo: false, sheets },
    history: uploaded?.history ?? null,
    historyNames: uploaded?.names ?? {},
    exportedClass,
  };
}

/**
 * A dated log (meals, diary) in date order for a file that leaves the app. A day filled in later is
 * stored after the newer rows (Undo relies on new rows being last), so on export the rows are put
 * in order; rows with no readable date keep their place at the end.
 */
export function inDateOrder(sheet: SheetData): SheetData {
  const dateCol = sheet.columns.find((c) => /^(date|dinank|tareekh)$/.test(normHeader(c)));
  if (!dateCol || sheet.name === HISTORY_TAB) return sheet;
  const keyed = sheet.rows.map((row, i) => ({ row, i, date: normalizeDateCell(row[dateCol] ?? null) }));
  const sorted = [...keyed].sort((a, b) => (a.date && b.date ? a.date.localeCompare(b.date) || a.i - b.i : a.date ? -1 : b.date ? 1 : a.i - b.i));
  return sorted.every((k, i) => k.i === i) ? sheet : { ...sheet, rows: sorted.map((k) => k.row) };
}

function toWorksheet(sheet: SheetData): XLSX.WorkSheet {
  const aoa: CellValue[][] = [sheet.columns, ...sheet.rows.map((r) => sheet.columns.map((c) => r[c] ?? null))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = sheet.columns.map((c) => {
    const longest = sheet.rows.reduce((n, r) => Math.max(n, String(r[c] ?? '').length), c.length);
    return { wch: Math.min(60, longest + 2) };
  });
  return ws;
}

function smsSheet(queue: SmsItem[]): SheetData {
  return {
    name: 'SMS_Queue',
    columns: ['Created', 'Student_Name', 'Roll_No', 'Parent_Phone', 'Language', 'Message', 'Status'],
    rows: queue.map((m) => ({
      Created: m.createdAt,
      Student_Name: m.studentName,
      Roll_No: m.roll,
      Parent_Phone: m.phone,
      Language: m.lang,
      Message: m.text,
      Status: m.status,
    })),
  };
}

function stamp(): string {
  return toISODate(new Date());
}

/** Every recorded day as one row per student, oldest first: the backup of the dated register (SF-12). */
export function historySheet(history: StoredHistory, people: Map<string, HistoryPerson> = new Map()): SheetData {
  const rows: Row[] = [];
  for (const date of Object.keys(history).sort()) {
    for (const [key, status] of Object.entries(history[date])) {
      const who = people.get(key);
      // The Student_ID is what ties a line to its student when the file is opened again: names can
      // change, and a student who has left is in no other tab.
      rows.push({ Date: date, Roll_No: who?.roll ?? null, Student_Name: who?.name ?? key, Status: status || null, Student_ID: who && who.name !== key ? key : null });
    }
  }
  return { name: HISTORY_TAB, columns: ['Date', 'Roll_No', 'Student_Name', 'Status', 'Student_ID'], rows };
}

function infoSheet(workbook: Workbook, history: StoredHistory): SheetData {
  const days = Object.keys(history).sort();
  const pairs: [string, CellValue][] = [
    ['App', 'ShikshaFlow'],
    ['Format', FILE_FORMAT],
    ['Class', workbook.classLabel],
    ['Exported', new Date().toISOString()],
    ['Days of attendance', days.length],
    ['First day', days[0] ?? null],
    ['Last day', days[days.length - 1] ?? null],
    ['Note', `The ${HISTORY_TAB} tab is the day-wise register. Open this file in ShikshaFlow (Open an Excel register) to restore it.`],
  ];
  return { name: INFO_TAB, columns: ['Key', 'Value'], rows: pairs.map(([Key, Value]) => ({ Key, Value })) };
}

/**
 * Portal-ready .xlsx: every tab exactly as shown, the SMS queue when it has entries and, when the
 * dated history is given, an Attendance_History tab plus a ShikshaFlow_Info tab - so this file is
 * also a complete backup that can be opened again to restore the class.
 */
export function exportWorkbookXlsx(workbook: Workbook, smsQueue: SmsItem[], opts: { history?: StoredHistory; fileName?: string } = {}): string {
  const book = XLSX.utils.book_new();
  const used = new Set<string>();
  const extra: SheetData[] = [];
  if (opts.history) {
    extra.push(historySheet(opts.history, historyPeople(workbook)), infoSheet(workbook, opts.history));
  }
  for (const sheet of [...workbook.sheets.map(inDateOrder), ...(smsQueue.length > 0 ? [smsSheet(smsQueue)] : []), ...extra]) {
    let name = sheet.name.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet';
    // Counting up, not by how many tabs are already named: trimming to Excel's 31 characters can
    // land on the same name twice, and a fixed suffix then never gets past it.
    for (let n = used.size; used.has(name); n++) name = `${name.slice(0, 28)}_${n}`;
    used.add(name);
    XLSX.utils.book_append_sheet(book, toWorksheet(sheet), name);
  }
  const base = workbook.fileName.replace(/\.[^.]+$/, '') || 'ShikshaFlow';
  const fileName = opts.fileName ?? `${base}_${stamp()}.xlsx`;
  XLSX.writeFile(book, fileName, { bookType: 'xlsx', compression: true });
  return fileName;
}

function download(fileName: string, mime: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * A CSV cell that starts with = + - @ (or a tab / carriage return) is run as a formula when the
 * file is opened in Excel or Sheets, so a student "name" like =HYPERLINK(...) becomes a live link
 * (SF-31). Such text gets a leading apostrophe; real numbers are left alone.
 */
export { csvSafe };

/** Portal-ready .csv for one tab. UTF-8 with BOM so Excel shows Hindi and Telugu correctly. */
export function exportSheetCsv(sheet: SheetData, workbook: Workbook): string {
  const ordered = inDateOrder(sheet);
  const safe: SheetData = { ...ordered, rows: ordered.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, csvSafe(v)]))) as Row[] };
  const csv = XLSX.utils.sheet_to_csv(toWorksheet(safe));
  const base = workbook.fileName.replace(/\.[^.]+$/, '') || 'ShikshaFlow';
  const fileName = `${base}_${sheet.name.replace(/\s+/g, '_')}_${stamp()}.csv`;
  download(fileName, 'text/csv;charset=utf-8', `﻿${csv}`);
  return fileName;
}

export function exportSmsCsv(queue: SmsItem[], workbook: Workbook): string {
  return exportSheetCsv(smsSheet(queue), workbook);
}
