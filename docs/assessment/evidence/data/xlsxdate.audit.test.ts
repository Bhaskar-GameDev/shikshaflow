import './setup';
import { it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseWorkbookFile } from '/home/user/shikshaflow/src/lib/xlsxIO';
it('Excel-style date serial with date format', async () => {
  // what Excel itself writes: numeric serial + date number format. 46361 = 2026-12-05
  const ws: XLSX.WorkSheet = { '!ref': 'A1:B4', A1: { t: 's', v: 'Date' }, B1: { t: 's', v: 'MDM_Count' },
    A2: { t: 'n', v: 46361, z: 'dd-mm-yyyy' }, B2: { t: 'n', v: 30 },
    A3: { t: 'n', v: 46357, z: 'yyyy-mm-dd' }, B3: { t: 'n', v: 31 },
    A4: { t: 'n', v: 46361.5, z: 'dd/mm/yyyy hh:mm' }, B4: { t: 'n', v: 32 } };
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, ws, 'MDM_Log');
  const buf = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  const wb = await parseWorkbookFile(new File([buf], 'Class_6A.xlsx'));
  console.log('[DATE]', process.env.TZ, JSON.stringify(wb.sheets[0].rows.map((r) => r.Date)), '(expected 2026-12-05, 2026-12-01, 2026-12-05)');
});
