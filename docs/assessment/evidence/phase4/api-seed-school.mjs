// Sets up a small school on the local server: a headteacher, one teacher, Class 6A with the demo names.
const B = 'http://localhost:4198';
const j = async (m, p, t, b) => { const r = await fetch(`${B}/api/${p}`, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json() }; };
const names = ['Ravi Kumar', 'Sita Devi', 'Arjun Reddy', 'Meena Kumari', 'Ravi Teja', 'Pooja Sharma', 'Kiran Rao', 'Anita Singh'];
const wb = { fileName: 'Class_6A.xlsx', classLabel: '6A', isDemo: false, sheets: [
  { name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Parent_Phone', 'Status', 'Last_Updated'], rows: names.map((n, i) => ({ Roll_No: String(i + 1).padStart(2, '0'), Student_Name: n, Parent_Phone: `98480000${10 + i}`, Status: '', Last_Updated: '' })) },
  { name: 'MDM_Log', columns: ['Date', 'Class', 'Total_Present', 'MDM_Count', 'Status'], rows: [] },
] };
let r = await j('POST', 'setup', null, { setupToken: 'setup-code-for-test', name: 'Rao Sir', pin: '246810' }); console.log('setup', r.s); const head = r.j.token;
r = await j('PUT', 'staff/u-lakshmi', head, { name: "Lakshmi Ma'am", role: 'teacher', classes: ['6A'], pin: '1357' }); console.log('teacher', r.s);
r = await j('PUT', 'classes/6A', head, { workbook: wb, history: {}, baseRev: 0 }); console.log('class', r.s, JSON.stringify(r.j));
