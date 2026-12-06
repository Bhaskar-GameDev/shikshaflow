import './setup';
import { it } from 'vitest';
import { createHash } from 'crypto';
import { snapshotDay, recordDay, hydrateDay, atDate, todayISO, repairCarriedOverDays } from '/home/user/shikshaflow/src/lib/dayAttendance';
import { attendanceFor, computeRisks, marksFor } from '/home/user/shikshaflow/src/lib/insights';
import { summarizeClass, schoolTotals } from '/home/user/shikshaflow/src/lib/school';
import { DEMO_CLASSES, buildDemoWorkbook, buildDemoHistory, buildDemoReading } from '/home/user/shikshaflow/src/data/demoClasses';
import { previousSchoolDays, normalizeDateCell, toISODate } from '/home/user/shikshaflow/src/lib/dates';
import * as S from '/home/user/shikshaflow/src/store/storage';
import { hashPin, DEMO_STAFF } from '/home/user/shikshaflow/src/auth/users';
import { estimateSavedSeconds } from '/home/user/shikshaflow/src/lib/timeSaved';
const L = (...a: unknown[]) => console.log('[LOGIC]', ...a);

it('duplicate names share one history key', () => {
  const wb: any = { fileName: 'x', classLabel: 'T', isDemo: false, sheets: [{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Status'], rows: [
    { Roll_No: '01', Student_Name: 'Ravi Kumar', Status: 'Present' }, { Roll_No: '02', Student_Name: 'Ravi Kumar', Status: 'Absent' }] }] };
  const h = recordDay({}, wb, '2026-12-05');
  L('dup history', JSON.stringify(h));
  const back = hydrateDay(wb, h, '2026-12-05');
  L('dup rehydrated', JSON.stringify(back.sheets[0].rows.map((r: any) => r.Status)));
});

it('rename student loses history', () => {
  const h = { '2026-12-01': { 'Ravi Kumar': 'Absent' as const }, '2026-12-02': { 'Ravi Kumar': 'Absent' as const }, '2026-12-03': { 'Ravi Kumar': 'Absent' as const } };
  L('stats old name', JSON.stringify(attendanceFor('Ravi Kumar', h, '2026-12-06')));
  L('stats after rename to "Ravi Kumar Reddy"', JSON.stringify(attendanceFor('Ravi Kumar Reddy', h, '2026-12-06')));
});

it('demo data insights vs hand computation', () => {
  const now = new Date(2026, 11, 7, 10, 0); // Monday
  const c = DEMO_CLASSES[0];
  const wb = buildDemoWorkbook(c.label, c.names, now);
  const h = buildDemoHistory(c.label, c.names, now);
  const days = Object.keys(h).sort();
  L('demo days', days.length, days[0], '..', days[days.length - 1], 'sundays included?', days.some((d) => new Date(d + 'T00:00').getDay() === 0));
  const today = toISODate(now);
  for (const n of ['Ravi Kumar', 'Ganesh Yadav', 'Imran Khan', 'Lokesh Goud']) {
    const p = days.filter((d) => h[d][n] === 'Present').length, a = days.filter((d) => h[d][n] === 'Absent').length;
    let streak = 0; for (const d of [...days].reverse()) { if (h[d][n] === 'Absent') streak++; else break; }
    const s = attendanceFor(n, h, today);
    L(n, 'hand', { p, a, pct: Math.round(p / (p + a) * 100), streak }, 'code', { p: s.present, a: s.absent, pct: s.pct, streak: s.absentStreak });
  }
  const marks = wb.sheets.find((s) => s.name === 'Marks_PMR')!;
  L('Lokesh marks', JSON.stringify(marksFor('Lokesh Goud', marks.rows, marks.columns)));
  const risks = computeRisks(c.names, h, today, marks.rows, marks.columns, buildDemoReading('6A', now));
  L('risks', JSON.stringify(risks.map((r) => [r.name, r.reasons])));
  // hand: who has <7/20 in >=2 subjects
  const weak = marks.rows.filter((r: any) => ['Maths_UT2', 'Science_UT2', 'English_UT2'].filter((k) => typeof r[k] === 'number' && r[k] < 7).length >= 2).map((r: any) => r.Student_Name);
  L('hand below-pass>=2', JSON.stringify(weak));
  // 75% rule hand
  const low = c.names.filter((n) => { const p = days.filter((d) => h[d][n] === 'Present').length; const a = days.filter((d) => h[d][n] === 'Absent').length; return p + a >= 5 && Math.round(p / (p + a) * 100) < 75; });
  L('hand <75%', JSON.stringify(low));
  const sum = summarizeClass('6A', wb, h, buildDemoReading('6A', now), today);
  L('summary today (unmarked)', JSON.stringify({ ...sum, risks: sum.risks.length }));
  L('MDM rows', JSON.stringify(wb.sheets[1].rows.map((r: any) => [r.Date, r.Total_Present, r.MDM_Count])));
  // check MDM total present matches history present counts
  const mism = wb.sheets[1].rows.filter((r: any) => r.Total_Present !== c.names.filter((n) => h[r.Date]?.[n] === 'Present').length);
  L('MDM Total_Present vs history mismatches', mism.length);
});

it('edge: rounding at 75 boundary, student added mid-month, future-dated history, divide by zero', () => {
  // 74.5% rounds to 75 -> not flagged
  const h: any = {}; for (let i = 0; i < 200; i++) h[`2026-0${1 + (i % 9)}-${String(1 + Math.floor(i / 9)).padStart(2, '0')}`] = { X: i < 149 ? 'Present' : 'Absent' };
  const s = attendanceFor('X', h, '2026-12-31');
  L('149/200 = 74.5% -> pct', s.pct, 'flagged?', computeRisks(['X'], h, '2026-12-31', [], [], []).length > 0);
  const h2: any = { '2026-12-01': { A: 'Present' }, '2026-12-02': { A: 'Present' }, '2026-12-03': { A: 'Present', New: 'Absent' } };
  L('mid-month joiner New', JSON.stringify(attendanceFor('New', h2, '2026-12-06')));
  const h3: any = { '2026-12-20': { A: 'Absent' }, '2026-12-21': { A: 'Absent' }, '2026-12-22': { A: 'Absent' } };
  L('future-dated history counted by insights?', JSON.stringify(attendanceFor('A', h3, '2026-12-06')));
  L('summary for empty wb', JSON.stringify(schoolTotals([summarizeClass('E', { fileName: '', classLabel: 'E', isDemo: false, sheets: [] }, {}, [], '2026-12-06')])));
  // marks: Max_Marks 0 / missing
  L('marksFor Max_Marks 0', JSON.stringify(marksFor('A', [{ Student_Name: 'A', Maths: 3, Max_Marks: 0 }], ['Student_Name', 'Maths', 'Max_Marks'])));
});

it('dates & TZ', () => {
  L('TZ', process.env.TZ, 'todayISO(2026-12-05T20:00Z)=', todayISO(new Date('2026-12-05T20:00:00Z')), 'atDate', atDate('2026-12-01', new Date(2026, 11, 6, 23, 59)).toString());
  L('normalizeDateCell', JSON.stringify(['05-12-2026', '5/12/2026', '2026-12-05', '12/05/2026', '31-02-2026', 46361, '13-13-2026', ' 2026/1/2 ', '05.12.26'].map((v) => [v, normalizeDateCell(v as any)])));
  L('previousSchoolDays from Mon 2026-12-07', previousSchoolDays(new Date(2026, 11, 7), 7).map(toISODate).join(','));
  // DST zone: atDate at 2:30 on spring-forward day
  L('atDate DST', atDate('2026-03-08', new Date(2026, 0, 1, 2, 30)).toString());
});

it('storage: corrupt / partial / wrong types', () => {
  localStorage.setItem(S.KEYS.classList, '{not json');
  L('corrupt classList ->', JSON.stringify(S.loadClassList()));
  localStorage.setItem(S.classWorkbookKey('6A'), JSON.stringify({ fileName: 'a', classLabel: '6A', sheets: [{ name: 'A', columns: ['x'], rows: [null] }] }));
  L('workbook with a null row ->', S.loadClassWorkbook('6A'));
  localStorage.setItem(S.attHistoryKey('6A'), JSON.stringify({ '2026-12-01': { Ravi: 'P', Sita: 'Absent' }, 'garbage': 5, 'not-a-date': { X: 'Present' } }));
  L('history with P/garbage keys ->', JSON.stringify(S.loadAttendanceHistory('6A')));
  localStorage.setItem(S.KEYS.settings, JSON.stringify({ groqKey: 123, online: 'yes', smsLang: 'fr' }));
  L('settings wrong types ->', JSON.stringify(S.loadSettings()));
  localStorage.setItem(S.KEYS.undo, JSON.stringify([{ id: 'u', cells: [{ sheet: 'Attendance', rowIndex: 99999, column: 'Status', oldValue: 'x', newValue: 'y' }], appended: [{ sheet: 'Attendance', count: 500 }], smsIds: [] }]));
  L('undo record with absurd indices accepted ->', S.loadUndoStack().length);
});

it('storage quota: save() returns false; which callers ignore it', () => {
  (localStorage as any).quota = 1000;
  const ok = S.save('shikshaflow.big', 'x'.repeat(2000));
  L('save over quota returned', ok);
  S.saveAttendanceHistory('6A', { '2026-12-06': Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`S${i}`, 'Present'])) } as any);
  L('saveAttendanceHistory over quota threw? no. stored value still old?', localStorage.getItem(S.attHistoryKey('6A'))?.slice(0, 60));
  (localStorage as any).quota = Infinity;
});

it('PIN brute force cost', async () => {
  const target = await hashPin('u-rao', '9999');
  const t0 = performance.now();
  let found = '';
  for (let i = 0; i < 10000; i++) { const p = String(i).padStart(4, '0'); if (createHash('sha256').update(`shikshaflow:u-rao:${p}`).digest('hex') === target) { found = p; break; } }
  L('cracked headteacher PIN offline from localStorage hash:', found, 'in', Math.round(performance.now() - t0), 'ms');
  const t1 = performance.now(); for (let i = 0; i < 10000; i++) await hashPin('u-rao', String(i).padStart(4, '0')); L('full 10k keyspace via WebCrypto', Math.round(performance.now() - t1), 'ms');
});

it('repairCarriedOverDays deletes legitimately identical days', () => {
  // Two real days where everyone was present: identical snapshots. Register has an updated column, last stamp is only on latest day.
  const wb: any = { fileName: 'x', classLabel: 'T', isDemo: false, sheets: [{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Status', 'Last_Updated'], rows: [
    { Roll_No: '01', Student_Name: 'A', Status: 'Present', Last_Updated: '2026-12-04 09:00' }, { Roll_No: '02', Student_Name: 'B', Status: 'Present', Last_Updated: '2026-12-04 09:00' }] }] };
  const h: any = { '2026-12-02': { A: 'Present', B: 'Present' }, '2026-12-03': { A: 'Present', B: 'Present' }, '2026-12-04': { A: 'Present', B: 'Present' } };
  L('repair removed', JSON.stringify(repairCarriedOverDays(h, wb).removed));
});
