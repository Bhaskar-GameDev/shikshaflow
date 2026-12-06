import { assessSignal } from '/home/user/shikshaflow/src/agent/noise';
import { inspectWorkbook } from '/home/user/shikshaflow/src/agent/schema';
import { turn, describe, demo } from './harness';
import type { Workbook } from '/home/user/shikshaflow/src/types';

console.log('## noise gate');
const valid = [
  ['Sita absent', 30, null],
  ['Ravi Kumar absent... Sita absent...', 30, null],
  ['Ravi Kumar absent… Sita Devi absent…', 30, null],
  ['MDM 30', 30, 0.4],
  ['sab present', 30, 0.3],
  ['Sita absent', 69.9, null],
  ['Sita absent', 70, null],
  ['Who is absent?? Sita??', 30, null],
] as const;
for (const [t, db, c] of valid) console.log(JSON.stringify(t), db, c, '->', JSON.stringify(assessSignal(t, db, c)));

console.log('\n## schema variants');
function clone(wb: Workbook): Workbook {
  return JSON.parse(JSON.stringify(wb));
}
const base = demo('6A').wb;
const roles = (wb: Workbook) => inspectWorkbook(wb).sheets.map((s) => `${s.name}=${s.role}`).join(', ');

// 1. renamed columns (Hindi-ish headers)
const renamed = clone(base);
renamed.sheets[0].columns = ['Sr No', 'Vidyarthi Ka Naam', 'Mobile', 'Hajri', 'Updated At'];
renamed.sheets[0].rows = renamed.sheets[0].rows.map((r) => ({ 'Sr No': r.Roll_No, 'Vidyarthi Ka Naam': r.Student_Name, Mobile: r.Parent_Phone, Hajri: r.Status, 'Updated At': r.Last_Updated }));
renamed.sheets[0].name = 'Hajri Register';
console.log('renamed:', roles(renamed));

// 2. Attendance header literally "Attendance" with values P/A, columns reordered, extra columns
const reordered = clone(base);
reordered.sheets[0].columns = ['Status', 'Gender', 'Student_Name', 'Roll_No', 'Father Name', 'Parent_Phone', 'Last_Updated'];
reordered.sheets[0].rows = reordered.sheets[0].rows.map((r, i) => ({ ...r, Gender: i % 2 ? 'F' : 'M', 'Father Name': 'X' }));
console.log('reordered:', roles(reordered), 'nameCol=', inspectWorkbook(reordered).attendance?.cols.name);

// 3. "Father Name" column placed BEFORE Student name
const fatherFirst = clone(base);
fatherFirst.sheets[0].columns = ['Roll_No', 'Father_Name', 'Student_Name', 'Parent_Phone', 'Status', 'Last_Updated'];
console.log('fatherFirst nameCol=', inspectWorkbook(fatherFirst).attendance?.cols.name);

// 4. "Name of Student" plus "Class Teacher Name"
const ambiguousName = clone(base);
ambiguousName.sheets[0].columns = ['Roll_No', 'Name', 'Mother Name', 'Parent_Phone', 'Status', 'Last_Updated'];
console.log('Name col=', inspectWorkbook(ambiguousName).attendance?.cols.name);

// 5. Marks sheet with "Total" & "Grade" plus a "Hindi" subject; MDM missing
const noMdm = clone(base);
noMdm.sheets = noMdm.sheets.filter((s) => s.name !== 'MDM_Log');
console.log('noMdm:', roles(noMdm));
console.log('  MDM 30 ->', describe(await turn('Ravi Kumar absent, MDM 30', { wb: noMdm })));

// 6. Missing attendance tab
const noAtt = clone(base);
noAtt.sheets = noAtt.sheets.filter((s) => s.name !== 'Attendance');
console.log('noAtt:', roles(noAtt));
console.log('  Ravi Kumar absent ->', describe(await turn('Ravi Kumar absent, MDM 30', { wb: noAtt })));
console.log('  Maths UT2 marks Sita 15 ->', describe(await turn('Maths UT2 marks Sita 15', { wb: noAtt })));

// 7. Diary sheet whose header is "Remarks" + "Date" + "Period" — ok. A "Status" column on Marks tab
const marksStatus = clone(base);
marksStatus.sheets[2].columns = [...marksStatus.sheets[2].columns, 'Result_Status'];
marksStatus.sheets[2].name = 'Sheet3';
console.log('marks renamed Sheet3 w/ status:', roles(marksStatus));

// 8. attendance tab with a "Present" column (Y/N) instead of Status
const presentCol = clone(base);
presentCol.sheets[0].columns = ['Roll_No', 'Student_Name', 'Parent_Phone', 'Present', 'Last_Updated'];
console.log('present Y/N col:', roles(presentCol));

// 9. Two attendance-like tabs: older month first
const twoAtt = clone(base);
twoAtt.sheets.unshift({ name: 'Attendance_Nov', columns: ['Roll_No', 'Student_Name', 'Status'], rows: twoAtt.sheets[0].rows.map((r) => ({ Roll_No: r.Roll_No, Student_Name: r.Student_Name, Status: 'Present' })) });
console.log('twoAtt:', roles(twoAtt), '-> attendance =', inspectWorkbook(twoAtt).attendance?.name);
const t9 = await turn('Ravi Kumar absent', { wb: twoAtt });
console.log('  Ravi Kumar absent writes to', t9.kind === 'staged' ? [...new Set(t9.plan.mutations.map((m) => m.sheet))] : t9.kind);

// 10. Marks tab columns with "Maths (20)" style headers and Max per subject
const marksHdr = clone(base);
marksHdr.sheets[2].columns = ['Roll_No', 'Student_Name', 'Maths UT-2', 'Science UT-2', 'English UT-2', 'Maths UT-1', 'Max_Marks'];
console.log('marksHdr subjectCols', inspectWorkbook(marksHdr).marks?.subjectColumns);
console.log('  Maths marks Sita 15 (no test, 2 Maths cols) ->', describe(await turn('Maths marks Sita 15', { wb: marksHdr })));
console.log('  UT2 Maths marks Sita 15 ->', describe(await turn('UT2 Maths marks Sita 15', { wb: marksHdr })));
console.log('  UT1 Maths marks Sita 15 ->', describe(await turn('UT1 Maths marks Sita 15', { wb: marksHdr })));

// 11. a roster with duplicate exact full names
const dup = clone(base);
dup.sheets[0].rows[5].Student_Name = 'Sita Devi';
console.log('dup exact names "Sita Devi absent" ->', describe(await turn('Sita Devi absent', { wb: dup })));
