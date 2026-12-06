import './setup';
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import * as fs from 'fs';
import { parseWorkbookFile, exportWorkbookXlsx } from '/home/user/shikshaflow/src/lib/xlsxIO';
import { inspectWorkbook } from '/home/user/shikshaflow/src/agent/schema';
import { snapshotDay, hydrateDay, recordDay } from '/home/user/shikshaflow/src/lib/dayAttendance';
(XLSX as any).set_fs?.(fs);
const OUT = '/tmp/claude-0/s/020875640366/scratchpad/audit/data/out';
fs.mkdirSync(OUT, { recursive: true });
process.chdir(OUT);

function fileFrom(book: XLSX.WorkBook, name: string): File {
  const buf = XLSX.write(book, { type: 'buffer', bookType: name.endsWith('.csv') ? 'csv' : 'xlsx' });
  fs.writeFileSync(`${OUT}/${name}`, buf);
  return new File([buf], name);
}
const log = (...a: unknown[]) => console.log('[XLSX]', ...a);

describe('xlsx import/export', () => {
  it('shapes: title row, merged cells, serial dates, Date cells, formulas, hindi, empty rows, extra cols, multi-sheet', async () => {
    const book = XLSX.utils.book_new();
    const att = XLSX.utils.aoa_to_sheet([
      ['Class 6A Attendance Register - Govt School'],          // title row (merged)
      [],
      ['Roll No', 'Student Name', 'Mobile', 'Status', 'Caste', 'DOB'],
      ['01', 'रवि कुमार', 9000000101, 'P', 'OBC', new Date(2014, 4, 3)],
      [],
      [2, 'Sita Devi', '9000000102', 'A', 'SC', 41772],
      [3, 'Arjun Reddy', null, 'present', null, '03/05/2014'],
      [4, 'Total', { f: 'COUNTIF(D4:D7,"P")' } as any],
    ], { cellDates: true });
    att['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }];
    // formula cell with cached value
    att['C8'] = { t: 'n', f: 'COUNTIF(D4:D7,"P")', v: 1 };
    XLSX.utils.book_append_sheet(book, att, 'Attendance');
    const mdm = XLSX.utils.aoa_to_sheet([['Date', 'Class', 'MDM_Count'], [46000, '6A', 30], [new Date(2026, 11, 5), '6A', 31], ['05-12-2026', '6A', 29]], { cellDates: true });
    XLSX.utils.book_append_sheet(book, mdm, 'MDM');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), 'Empty');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['x', 'y'], [1, 2]]), 'SMS_Queue');
    const wb = await parseWorkbookFile(fileFrom(book, 'Class_6A_shapes.xlsx'));
    log('TZ', process.env.TZ, 'classLabel', JSON.stringify(wb.classLabel), 'sheets', wb.sheets.map((s) => s.name));
    const a = wb.sheets.find((s) => s.name === 'Attendance')!;
    log('Attendance columns', JSON.stringify(a.columns));
    log('Attendance rows', JSON.stringify(a.rows));
    log('MDM rows', JSON.stringify(wb.sheets.find((s) => s.name === 'MDM')!.rows));
    const sch = inspectWorkbook(wb);
    log('schema attendance', sch.attendance?.name, JSON.stringify(sch.attendance?.cols));
  });

  it('Hindi headers are detected?', async () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['क्रमांक', 'नाम', 'मोबाइल', 'उपस्थिति'], [1, 'रवि', 9000000101, 'P']]), 'उपस्थिति');
    const wb = await parseWorkbookFile(fileFrom(book, 'hindi.xlsx'));
    const sch = inspectWorkbook(wb);
    log('hindi schema', JSON.stringify(sch.sheets.map((s) => ({ n: s.name, role: s.role, cols: s.cols }))), 'classLabel', JSON.stringify(wb.classLabel));
  });

  it('round trip demo-like register incl. leading-zero rolls, phones, 1200 students; history is not exported', async () => {
    const names = Array.from({ length: 1200 }, (_, i) => `Student ${String.fromCharCode(65 + (i % 26))}${i}`);
    const src = {
      fileName: 'Class_7B_Register.xlsx', classLabel: '7B', isDemo: false,
      sheets: [
        { name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Parent_Phone', 'Status', 'Last_Updated'],
          rows: names.map((n, i) => ({ Roll_No: String(i + 1).padStart(2, '0'), Student_Name: n, Parent_Phone: `90000${String(i).padStart(5, '0')}`, Status: i % 3 ? 'Present' : 'Absent', Last_Updated: '2026-12-05 09:10' })) },
        { name: 'MDM_Log', columns: ['Date', 'Class', 'Total_Present', 'MDM_Count', 'Status'], rows: [{ Date: '2026-12-05', Class: '7B', Total_Present: 800, MDM_Count: 0, Status: 'Logged' }] },
        { name: 'A very long sheet name that exceeds thirty one chars', columns: ['k'], rows: [{ k: '=1+1' }] },
        { name: 'A very long sheet name that exceeds thirty one chars!', columns: ['k'], rows: [{ k: 'x' }] },
      ],
    };
    const t0 = Date.now();
    const fname = exportWorkbookXlsx(src as any, [{ id: 's1', commitId: 'c', studentName: 'Student A0', roll: '01', phone: '9000000000', lang: 'hi', text: 'नमस्ते', status: 'Queued', createdAt: '2026-12-05 09:10' }]);
    log('export took', Date.now() - t0, 'ms ->', fname);
    const buf = fs.readFileSync(`${OUT}/${fname}`);
    const back = await parseWorkbookFile(new File([buf], fname));
    log('reimport sheets', JSON.stringify(back.sheets.map((s) => `${s.name}:${s.rows.length}`)), 'classLabel', back.classLabel);
    const a0 = src.sheets[0].rows, a1 = back.sheets[0].rows;
    let diffs = 0; const samples: string[] = [];
    a0.forEach((r: any, i) => { for (const k of Object.keys(r)) if (r[k] !== (a1[i] as any)[k]) { diffs++; if (samples.length < 6) samples.push(`${i}.${k}: ${JSON.stringify(r[k])} -> ${JSON.stringify((a1[i] as any)[k])}`); } });
    log('attendance cell diffs', diffs, samples);
    log('MDM row back', JSON.stringify(back.sheets[1].rows[0]));
    log('formula-like text back', JSON.stringify(back.sheets[2].rows[0]), 'raw cell', JSON.stringify(XLSX.read(buf).Sheets[back.sheets[2].name]['A2']));
    // dated history only lives in localStorage; the workbook only has today's view
    const book = XLSX.read(buf);
    log('exported tab names', JSON.stringify(book.SheetNames));
  });

  it('CSV import (Excel save-as CSV with BOM, dd-mm-yyyy dates)', async () => {
    const csv = '﻿Roll_No,Student_Name,Parent_Phone,Status\n01,Ravi Kumar,9000000101,P\n02,Sita,09000000102,A\n';
    const wb = await parseWorkbookFile(new File([csv], 'Class_5C.csv'));
    log('csv', JSON.stringify(wb.sheets[0].columns), JSON.stringify(wb.sheets[0].rows), wb.classLabel);
  });

  it('upload of yesterday-marked register: status column gets recorded as today (no hydrate on upload)', async () => {
    // Mirrors loadUploadedWorkbook -> replaceWorkbook(next) (no hydrateDay) -> persistence effect recordDay(stored, workbook, attendanceDate)
    const wb: any = { fileName: 'x.xlsx', classLabel: '6A', isDemo: false, sheets: [{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Status'], rows: [{ Roll_No: '01', Student_Name: 'Ravi', Status: 'A' }, { Roll_No: '02', Student_Name: 'Sita', Status: 'P' }] }] };
    const hist = recordDay({}, wb, '2026-12-06');
    log('history written for today from uploaded file marks', JSON.stringify(hist));
  });
});
