import * as XLSX from 'xlsx';
import { detectClassLabel } from '../agent/schema';
import { toISODate } from './dates';
import { SMS_TAB, type CellValue, type Row, type SheetData, type SmsItem, type Workbook } from '../types';

/** Real .xlsx in, real .xlsx / .csv out (SheetJS). Everything stays in the browser. */

function toCell(v: unknown): CellValue {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : toISODate(v);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const s = String(v).trim();
  return s === '' ? null : s;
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
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
  const headerIndex = grid.findIndex((r) => Array.isArray(r) && r.some((c) => c !== null && String(c).trim() !== ''));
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

/** Parses an uploaded workbook. The first non-empty row of each tab is treated as its header. */
export async function parseWorkbookFile(file: File): Promise<Workbook> {
  const buffer = await file.arrayBuffer();
  const book = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheets: SheetData[] = [];
  for (const name of book.SheetNames) {
    if (name === SMS_TAB.replace(' ', '_')) continue;
    const sheet = readSheet(name, book.Sheets[name]);
    if (sheet) sheets.push(sheet);
  }
  if (sheets.length === 0) throw new Error('This file has no tabs with a header row.');
  return { fileName: file.name, classLabel: detectClassLabel({ sheets }, file.name), isDemo: false, sheets };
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

/** Portal-ready .xlsx: every tab exactly as shown, plus the SMS queue when it has entries. */
export function exportWorkbookXlsx(workbook: Workbook, smsQueue: SmsItem[]): string {
  const book = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const sheet of [...workbook.sheets, ...(smsQueue.length > 0 ? [smsSheet(smsQueue)] : [])]) {
    let name = sheet.name.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet';
    while (used.has(name)) name = `${name.slice(0, 28)}_${used.size}`;
    used.add(name);
    XLSX.utils.book_append_sheet(book, toWorksheet(sheet), name);
  }
  const base = workbook.fileName.replace(/\.[^.]+$/, '') || 'ShikshaFlow';
  const fileName = `${base}_${stamp()}.xlsx`;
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

/** Portal-ready .csv for one tab. UTF-8 with BOM so Excel shows Hindi and Telugu correctly. */
export function exportSheetCsv(sheet: SheetData, workbook: Workbook): string {
  const csv = XLSX.utils.sheet_to_csv(toWorksheet(sheet));
  const base = workbook.fileName.replace(/\.[^.]+$/, '') || 'ShikshaFlow';
  const fileName = `${base}_${sheet.name.replace(/\s+/g, '_')}_${stamp()}.csv`;
  download(fileName, 'text/csv;charset=utf-8', `﻿${csv}`);
  return fileName;
}

export function exportSmsCsv(queue: SmsItem[], workbook: Workbook): string {
  return exportSheetCsv(smsSheet(queue), workbook);
}
