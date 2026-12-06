const XLSX = require('/home/user/shikshaflow/node_modules/xlsx');
const fs = require('fs'); fs.mkdirSync('files', { recursive: true });
// 1. Exported-yesterday register for an existing class 6A (statuses from 05-12), MDM date stored as an Excel date
const att = [['Roll_No', 'Student_Name', 'Parent_Phone', 'Status', 'Last_Updated'], ['01', 'Ravi Kumar', '9000000101', 'Absent', '2026-12-05 09:00'], ['02', 'Ravi Teja', '9000000102', 'Present', '2026-12-05 09:00'], ['03', 'Sita Devi', '9000000103', 'Present', '2026-12-05 09:00']];
const b = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet(att), 'Attendance');
const mdm = { '!ref': 'A1:E2', A1: { t: 's', v: 'Date' }, B1: { t: 's', v: 'Class' }, C1: { t: 's', v: 'Total_Present' }, D1: { t: 's', v: 'MDM_Count' }, E1: { t: 's', v: 'Status' },
  A2: { t: 'n', v: 46362, z: 'dd-mm-yyyy' }, B2: { t: 's', v: '7C' }, C2: { t: 'n', v: 2 }, D2: { t: 'n', v: 2 }, E2: { t: 's', v: 'Logged' } }; // 46362 = 2026-12-06 (today)
XLSX.utils.book_append_sheet(b, mdm, 'MDM_Log');
XLSX.writeFile(b, 'files/Class_7C_Register.xlsx');
// 2. Government-style register with a title row
const g = XLSX.utils.book_new();
const ws = XLSX.utils.aoa_to_sheet([['GOVT PRIMARY SCHOOL - CLASS 5 ATTENDANCE'], ['Roll No', 'Student Name', 'Mobile', 'Status'], [1, 'Ravi', 9000000201, 'P'], [2, 'Sita', 9000000202, 'A']]);
ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
XLSX.utils.book_append_sheet(g, ws, 'Sheet1');
XLSX.writeFile(g, 'files/Class_5_govt.xlsx');
console.log('ok');
