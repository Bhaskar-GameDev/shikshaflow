import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { inspectWorkbook } from '../agent/schema';
import { normalizeDateCell } from './dates';
import { asStored, historyPeople, historyToIds, withLeft } from './studentHistory';
import { HISTORY_TAB, INFO_TAB, exportWorkbookXlsx, historySheet, inDateOrder, parseWorkbookFile } from './xlsxIO';
import type { SheetData, Workbook } from '../types';

// Only the download is replaced; everything else in the library stays real.
vi.mock('xlsx', async (original) => ({ ...(await original<typeof XLSX>()), writeFile: vi.fn() }));

function xlsxFile(name: string, tabs: Record<string, unknown[][]>): File {
  const book = XLSX.utils.book_new();
  for (const [tab, aoa] of Object.entries(tabs)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(aoa), tab);
  const buf = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new File([buf], name);
}

describe('reading real-world registers (SF-18)', () => {
  it('skips a title row and finds the real header', async () => {
    const f = xlsxFile('register.xlsx', {
      Attendance: [
        ['Govt Primary School, Rampur - Attendance Register 2026-27'],
        [],
        ['Roll No', 'Student Name', 'Status'],
        ['01', 'Asha', 'P'],
        ['02', 'Ravi', 'A'],
      ],
    });
    const { workbook } = await parseWorkbookFile(f);
    expect(workbook.sheets[0].columns).toEqual(['Roll No', 'Student Name', 'Status']);
    expect(workbook.sheets[0].rows).toHaveLength(2);
    expect(inspectWorkbook(workbook).attendance?.name).toBe('Attendance');
  });

  it('understands Hindi and Telugu column titles', async () => {
    const hi = await parseWorkbookFile(xlsxFile('hi.xlsx', { 'हाजिरी': [['अनुक्रमांक', 'छात्र का नाम', 'उपस्थिति', 'मोबाइल'], ['1', 'आशा', 'P', '9876543210']] }));
    const a = inspectWorkbook(hi.workbook).attendance;
    expect(a?.cols).toMatchObject({ roll: 'अनुक्रमांक', name: 'छात्र का नाम', status: 'उपस्थिति', phone: 'मोबाइल' });
    const te = await parseWorkbookFile(xlsxFile('te.xlsx', { Sheet1: [['రోల్ నంబర్', 'విద్యార్థి పేరు', 'హాజరు'], ['1', 'లక్ష్మి', 'P']] }));
    expect(inspectWorkbook(te.workbook).attendance?.cols).toMatchObject({ roll: 'రోల్ నంబర్', name: 'విద్యార్థి పేరు', status: 'హాజరు' });
  });

  it('CSV keeps roll "01" and phone numbers as text, reads dates day-first, numbers as numbers', async () => {
    const csv = 'Roll_No,Student_Name,Parent_Phone,Date,Maths\n01,Asha,09876543210,05/12/2026,18\n';
    const { workbook } = await parseWorkbookFile(new File([csv], 'class_7c.csv'));
    expect(workbook.sheets[0].rows[0]).toMatchObject({ Roll_No: '01', Parent_Phone: '09876543210', Date: '05/12/2026', Maths: 18 });
    expect(normalizeDateCell(workbook.sheets[0].rows[0].Date)).toBe('2026-12-05');
  });

  it('Excel date cells become the same calendar day in any time zone (SF-35)', async () => {
    const ws = XLSX.utils.aoa_to_sheet([['Date', 'MDM_Count'], [46361, 30]]);
    ws.A2.z = 'dd-mm-yyyy';
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, ws, 'MDM_Log');
    const f = new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], 'mdm.xlsx');
    const { workbook } = await parseWorkbookFile(f);
    expect(workbook.sheets[0].rows[0].Date).toBe('2026-12-05');
  });

  it('rejects dates that do not exist', () => {
    expect(normalizeDateCell('31-02-2026')).toBeNull();
    expect(normalizeDateCell('2026-13-01')).toBeNull();
    expect(normalizeDateCell('29-02-2028')).toBe('2028-02-29');
  });
});

describe('exported files carry the day-wise register (SF-12)', () => {
  it('Attendance_History round-trips and the info tab names the class', async () => {
    const history = { '2026-12-04': { Asha: 'Absent' as const, Ravi: 'Present' as const }, '2026-12-05': { Asha: 'Present' as const, Ravi: '' as const } };
    const hist = historySheet(asStored(history));
    const f = xlsxFile('Class_6A_Register_2026-12-06.xlsx', {
      Attendance: [['Roll_No', 'Student_Name', 'Status'], ['01', 'Asha', 'Present'], ['02', 'Ravi', '']],
      [HISTORY_TAB]: [hist.columns, ...hist.rows.map((r) => hist.columns.map((c) => r[c]))],
      [INFO_TAB]: [['Key', 'Value'], ['App', 'ShikshaFlow'], ['Class', '6A']],
    });
    const parsed = await parseWorkbookFile(f);
    expect(parsed.workbook.sheets.map((s) => s.name)).toEqual(['Attendance']);
    expect(parsed.exportedClass).toBe('6A');
    expect(parsed.history).toEqual(history);
  });

  it('the backup ties each line to its student by ID, including a student who has left', async () => {
    const wb = {
      fileName: 'x.xlsx',
      classLabel: '6A',
      isDemo: false,
      sheets: [{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Status', 'Student_ID'], rows: [{ Roll_No: '01', Student_Name: 'Asha Rao', Status: '', Student_ID: 'SA' }] }],
      left: { SR: { name: 'Ravi', roll: '02' } },
    };
    const history = asStored({ '2026-12-04': { SA: 'Absent' as const, SR: 'Present' as const } });
    const hist = historySheet(history, historyPeople(wb));
    expect(hist.rows).toEqual([
      { Date: '2026-12-04', Roll_No: '01', Student_Name: 'Asha Rao', Status: 'Absent', Student_ID: 'SA' },
      { Date: '2026-12-04', Roll_No: '02', Student_Name: 'Ravi', Status: 'Present', Student_ID: 'SR' },
    ]);
    // Opened again after Asha was renamed in the file: her line still finds her, and Ravi is still named.
    const f = xlsxFile('Class_6A.xlsx', {
      Attendance: [['Roll_No', 'Student_Name', 'Status', 'Student_ID'], ['01', 'Asha R', '', 'SA']],
      [HISTORY_TAB]: [hist.columns, ...hist.rows.map((r) => hist.columns.map((c) => r[c]))],
    });
    const parsed = await parseWorkbookFile(f);
    expect(parsed.history).toEqual({ '2026-12-04': { SA: 'Absent', SR: 'Present' } });
    expect(parsed.historyNames).toEqual({ SA: { name: 'Asha Rao', roll: '01' }, SR: { name: 'Ravi', roll: '02' } });
    // The upload flow first notes who the file's IDs are, then puts the history on the register's IDs.
    const back = historyToIds(parsed.history!, withLeft(parsed.workbook, parsed.historyNames));
    expect(back.history).toEqual({ '2026-12-04': { SA: 'Absent', SR: 'Present' } });
    expect(back.workbook.left).toEqual({ SR: { name: 'Ravi', roll: '02' } });
  });
});

describe('CSV export safety (SF-31)', () => {
  it('formula-looking text gets an apostrophe, numbers do not', async () => {
    const { csvSafe } = await import('./xlsxIO');
    expect(csvSafe('=HYPERLINK("http://x","Ravi")')).toBe('\'=HYPERLINK("http://x","Ravi")');
    expect(csvSafe('+919876543210')).toBe("'+919876543210");
    expect(csvSafe('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvSafe('Ravi Kumar')).toBe('Ravi Kumar');
    expect(csvSafe(-5)).toBe(-5);
  });
});

describe('dated logs leave the app in date order (SF-38)', () => {
  const mdm = (dates: (string | null)[]) => ({ name: 'MDM_Log', columns: ['Date', 'Meals_Taken'], rows: dates.map((d, i) => ({ Date: d, Meals_Taken: i })) });

  it('puts a day that was filled in later back in its place and leaves the stored sheet alone', () => {
    const stored = mdm(['2026-12-01', '2026-12-03', '2026-12-02']);
    const out = inDateOrder(stored);
    expect(out.rows.map((r) => r.Date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(stored.rows.map((r) => r.Date)).toEqual(['2026-12-01', '2026-12-03', '2026-12-02']);
  });

  it('keeps two rows for the same day in the order they were added, and undated rows last', () => {
    const out = inDateOrder(mdm(['2026-12-02', null, '2026-12-01', '2026-12-02']));
    expect(out.rows.map((r) => [r.Date, r.Meals_Taken])).toEqual([['2026-12-01', 2], ['2026-12-02', 0], ['2026-12-02', 3], [null, 1]]);
  });

  it('returns the same sheet when it is already in order, has no date column, or is the history tab', () => {
    const ordered = mdm(['2026-12-01', '2026-12-02']);
    expect(inDateOrder(ordered)).toBe(ordered);
    const students = { name: 'Attendance', columns: ['Roll_No', 'Student_Name'], rows: [{ Roll_No: 2, Student_Name: 'B' }, { Roll_No: 1, Student_Name: 'A' }] };
    expect(inDateOrder(students)).toBe(students);
    const history = { ...mdm(['2026-12-03', '2026-12-01']), name: HISTORY_TAB };
    expect(inDateOrder(history)).toBe(history);
  });
});

describe('exporting tab names Excel cannot keep as they are', () => {
  it('finishes when trimming long tab names collides with a name already used', () => {
    // Excel allows 31 characters, so the last two tabs here arrive at the same name. The old code
    // then retried with a suffix that never changed, and the export hung with the phone frozen.
    const prefix = 'A'.repeat(28);
    const sheet = (name: string): SheetData => ({ name, columns: ['Roll_No'], rows: [{ Roll_No: 1 }] });
    const workbook: Workbook = {
      fileName: 'register.xlsx',
      classLabel: '6A',
      isDemo: false,
      sheets: [sheet(`${prefix}_2`), sheet(`${prefix}zzzQQQ`), sheet(`${prefix}zzzRRR`)],
    };

    exportWorkbookXlsx(workbook, []);

    const book = vi.mocked(XLSX.writeFile).mock.calls[0][0];
    expect(book.SheetNames).toHaveLength(3);
    expect(new Set(book.SheetNames).size).toBe(3);
    expect(book.SheetNames.every((n) => n.length <= 31)).toBe(true);
  });
});
