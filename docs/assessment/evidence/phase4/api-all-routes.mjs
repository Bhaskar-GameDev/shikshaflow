// End-to-end check of every school-server route over HTTP.
const B = process.env.B || 'http://localhost:4300';
let pass = 0, fail = 0;
const call = async (method, path, { token, body, raw, type } = {}) => {
  const headers = {}; if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json'; if (type) headers['content-type'] = type;
  const r = await fetch(`${B}/api/${path}`, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`); };
const wb = (label, names) => ({ fileName: `${label}.xlsx`, classLabel: label, isDemo: false, sheets: [{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Status'], rows: names.map((n, i) => ({ Roll_No: i + 1, Student_Name: n, Status: '' })) }] });

let r = await call('GET', 'health');
check('health: server configured, database reachable, first account needed', r.status === 200 && r.json.configured && r.json.reachable && r.json.needsSetup && r.json.setupAllowed, JSON.stringify(r.json));
check('health: reports which AI keys the server holds', r.json.ai.gemini && r.json.ai.groq && r.json.ai.sarvam);

r = await call('GET', 'classes'); check('no token -> 401', r.status === 401, r.json?.error);
r = await call('POST', 'setup', { body: { setupToken: 'wrong', name: 'Rao Sir', pin: '246810' } }); check('setup with a wrong code -> 403', r.status === 403, r.json?.error);
r = await call('POST', 'setup', { body: { setupToken: 'setup-code-for-test', name: 'Rao Sir', pin: '246810' } });
check('setup creates the first headteacher', r.status === 201 && r.json.user.role === 'headteacher'); const head = r.json.token; const headId = r.json.user.id;
r = await call('POST', 'setup', { body: { setupToken: 'setup-code-for-test', name: 'Other', pin: '111111' } }); check('setup a second time -> 409', r.status === 409, r.json?.error);

r = await call('PUT', 'staff/u-lakshmi', { token: head, body: { name: "Lakshmi Ma'am", role: 'teacher', classes: ['6A'], pin: '1357' } }); check('headteacher adds a teacher', r.status === 200 || r.status === 201, JSON.stringify(r.json).slice(0, 120));
r = await call('GET', 'auth/staff'); check('login screen staff list is public but has no PIN data', r.status === 200 && r.json.staff.length === 2 && !/pin|hash/i.test(r.text), r.text.slice(0, 160));
const teacherId = r.json.staff.find((s) => s.role === 'teacher').id;
r = await call('POST', 'auth/login', { body: { id: teacherId, pin: '0000' } }); check('wrong PIN -> 401 with tries left', r.status === 401 && r.json.attemptsLeft === 4, JSON.stringify(r.json));
r = await call('POST', 'auth/login', { body: { id: teacherId, pin: '1357' } }); check('teacher logs in', r.status === 200 && !!r.json.token); const teacher = r.json.token;
r = await call('GET', 'auth/me', { token: teacher }); check('auth/me returns the logged-in teacher', r.status === 200 && r.json.user.classes[0] === '6A');
r = await call('GET', 'auth/me', { token: teacher.slice(0, -3) + 'abc' }); check('tampered token -> 401', r.status === 401);

r = await call('PUT', 'classes/6A', { token: teacher, body: { workbook: wb('6A', ['Asha', 'Ravi']), history: {}, baseRev: 0 } }); check('teacher cannot create a class -> 403', r.status === 403, r.json?.error);
r = await call('PUT', 'classes/6A', { token: head, body: { workbook: wb('6A', ['Asha', 'Ravi']), history: {}, baseRev: 0 } }); check('headteacher creates Class 6A (version 1)', r.status === 200 && r.json.rev === 1);
r = await call('PUT', 'classes/3B', { token: head, body: { workbook: wb('3B', ['Aarav']), history: {}, baseRev: 0 } }); check('headteacher creates Class 3B', r.status === 200);
r = await call('GET', 'classes', { token: teacher }); check('teacher sees only their class', r.status === 200 && r.json.classes.map((c) => c.label).join() === '6A', JSON.stringify(r.json).slice(0, 140));
r = await call('GET', 'classes/3B', { token: teacher }); check("teacher cannot read another teacher's class -> 403", r.status === 403);
const day = { '2026-12-06': { Asha: 'Absent', Ravi: 'Present' } };
const reading = [{ id: 'rc-1', student: 'Asha', passageId: 'l1', level: 1, at: '2026-12-06T09:00:00.000Z', statuses: [], wordsCorrect: 20, accuracy: 0.9, wpm: 40 }];
r = await call('PUT', 'classes/6A', { token: teacher, body: { workbook: { ...wb('6A', ['Asha', 'Ravi']), reading }, history: day, baseRev: 1 } }); check('teacher saves the roll call and a reading check (version 2)', r.status === 200 && r.json.rev === 2);
r = await call('PUT', 'classes/6A', { token: head, body: { workbook: wb('6A', ['Asha']), history: {}, baseRev: 1 } }); check('a stale save is refused -> 409 with the school copy', r.status === 409 && r.json.current.rev === 2);
r = await call('GET', 'classes/6A', { token: head }); check('the saved day and reading check come back', r.status === 200 && r.json.class.history['2026-12-06'].Asha === 'Absent' && r.json.class.workbook.reading[0].id === 'rc-1' && r.json.class.updatedBy === "Lakshmi Ma'am", `updatedBy=${r.json?.class?.updatedBy}`);
r = await call('POST', 'classes/3B/rename', { token: head, body: { to: '3C' } }); check('headteacher renames 3B to 3C', r.status === 200, JSON.stringify(r.json).slice(0, 100));
r = await call('DELETE', 'classes/3C', { token: teacher }); check('teacher cannot delete a class -> 403', r.status === 403);
r = await call('DELETE', 'classes/3C', { token: head }); check('headteacher deletes 3C', r.status === 200);

r = await call('POST', 'audit', { token: teacher, body: { events: [{ id: 'e1', at: '2026-12-06T09:01:00.000Z', action: 'attendance_tap', summary: 'Asha marked Absent', classLabel: '6A', actor: 'Somebody Else' }] } }); check('phone uploads an activity event', r.status === 200, JSON.stringify(r.json));
r = await call('GET', 'audit', { token: head }); const tap = r.json?.events?.find((e) => e.action === 'attendance_tap');
check('the server stamps the real actor, keeps the claimed one', r.status === 200 && tap?.actor === "Lakshmi Ma'am" && tap?.claimedActor === 'Somebody Else', `actor=${tap?.actor}`);
check('refused actions were logged', r.json.events.some((e) => /refused/i.test(e.action + e.summary)));
r = await call('GET', 'audit/verify', { token: head }); check('activity-log hash chain is unbroken', r.status === 200 && r.json.ok === true, JSON.stringify(r.json));
r = await call('GET', 'audit/verify', { token: teacher }); check('teacher cannot run the chain check -> 403', r.status === 403);

const gem = { contents: [{ parts: [{ text: 'Reply with the single word ok' }] }] };
r = await call('POST', 'proxy/gemini/gemini-flash-latest', { token: teacher, body: gem }); check('Gemini proxy reaches Google (made-up key, so Google refuses it)', r.status === 400 && /API key not valid|API_KEY_INVALID/i.test(r.text), `${r.status} ${r.text.replace(/\s+/g, ' ').slice(0, 110)}`);
r = await call('POST', 'proxy/gemini/..%2Fevil', { token: teacher, body: gem }); check('Gemini proxy refuses an odd model name -> 400', r.status === 400, r.json?.error);
r = await call('POST', 'proxy/groq/chat', { token: teacher, body: { model: 'llama-3.3-70b-versatile', messages: [{ role: 'user', content: 'ok' }] } }); check('Groq chat proxy reaches Groq (made-up key refused)', r.status === 401, `${r.status} ${r.text.replace(/\s+/g, ' ').slice(0, 110)}`);
const fd = new FormData(); fd.append('model', 'whisper-large-v3-turbo'); fd.append('file', new Blob([new Uint8Array(64)], { type: 'audio/wav' }), 'a.wav');
let rr = await fetch(`${B}/api/proxy/groq/stt`, { method: 'POST', headers: { authorization: `Bearer ${teacher}` }, body: fd }); let t = await rr.text(); check('Groq speech proxy reaches Groq (made-up key refused)', rr.status === 401, `${rr.status} ${t.replace(/\s+/g, ' ').slice(0, 110)}`);
const fd2 = new FormData(); fd2.append('model', 'saaras:v3'); fd2.append('file', new Blob([new Uint8Array(64)], { type: 'audio/wav' }), 'a.wav');
rr = await fetch(`${B}/api/proxy/sarvam/stt`, { method: 'POST', headers: { authorization: `Bearer ${teacher}` }, body: fd2 }); t = await rr.text(); check('Sarvam speech proxy reaches Sarvam (made-up key refused)', rr.status === 403 || rr.status === 401, `${rr.status} ${t.replace(/\s+/g, ' ').slice(0, 110)}`);
r = await call('POST', 'proxy/gemini/gemini-flash-latest', { body: gem }); check('AI proxy without login -> 401', r.status === 401);
check('no AI key appears in any proxy answer', !/made-up-(gemini|groq|sarvam)/.test(t + r.text));

r = await call('PUT', `staff/${teacherId}`, { token: head, body: { pin: '9753' } }); check("headteacher resets the teacher's PIN", r.status === 200);
r = await call('GET', 'auth/me', { token: teacher }); check('the old session ends at once after a PIN reset -> 401', r.status === 401, r.json?.error);
for (let i = 0; i < 5; i++) r = await call('POST', 'auth/login', { body: { id: teacherId, pin: '0000' } });
check('five wrong PINs lock the account', r.status === 423 || r.status === 429, `${r.status} ${JSON.stringify(r.json).slice(0, 100)}`);
r = await call('POST', 'auth/login', { body: { id: teacherId, pin: '9753' } }); check('the right PIN is refused while locked', r.status !== 200, `${r.status}`);
r = await call('DELETE', `staff/${headId}`, { token: head }); check('the last headteacher cannot be removed', r.status === 409 || r.status === 400, `${r.status} ${r.json?.error}`);
r = await call('GET', 'nothing/here', { token: head }); check('unknown route -> 404 as JSON', r.status === 404 && !!r.json);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
