// Commit/undo end-to-end: runTurn -> applyPlan -> applyUndo, checking exact workbook equality.
import { turn, demo, NOW, TODAY, applyPlan, applyUndo } from './harness';
import { runPipeline } from '/home/user/shikshaflow/src/agent/pipeline';
import { buildPlan, applyFix } from '/home/user/shikshaflow/src/agent/planner';
import { splitByClass } from '/home/user/shikshaflow/src/agent/multiClass';
import { recordDay, hydrateDay } from '/home/user/shikshaflow/src/lib/dayAttendance';
import { toISODate } from '/home/user/shikshaflow/src/lib/dates';
import type { Workbook, UndoRecord } from '/home/user/shikshaflow/src/types';

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const firstDiff = (a: Workbook, b: Workbook): string => {
  for (const s of a.sheets) {
    const t = b.sheets.find((x) => x.name === s.name);
    if (!t) return `sheet ${s.name} missing`;
    if (!eq(s.columns, t.columns)) return `${s.name} columns differ`;
    if (s.rows.length !== t.rows.length) return `${s.name} rows ${s.rows.length} vs ${t.rows.length}`;
    for (let i = 0; i < s.rows.length; i++) if (!eq(s.rows[i], t.rows[i])) return `${s.name}[${i}] ${JSON.stringify(s.rows[i])} vs ${JSON.stringify(t.rows[i])}`;
  }
  if (a.sheets.length !== b.sheets.length) return `sheet count ${a.sheets.length} vs ${b.sheets.length}`;
  return 'none';
};

async function commitUndo(name: string, transcript: string, wb: Workbook, fixes: ((s: any, p: any) => any)[] = []) {
  const before = JSON.parse(JSON.stringify(wb));
  const out = await turn(transcript, { wb });
  if (out.kind !== 'staged') return console.log(name, 'NOT STAGED', out.kind);
  let staged = out.staged;
  for (const f of fixes) staged = f(staged, buildPlan(staged, wb, { now: NOW, smsLang: 'auto' }));
  const plan = buildPlan(staged, wb, { now: NOW, smsLang: 'auto' });
  const c = applyPlan(wb, plan, 'c1', NOW);
  const inputUntouched = eq(wb, before);
  const changed = !eq(c.workbook, before);
  const u = applyUndo(c.workbook, c.undo);
  console.log(`${name}: mutations=${plan.mutations.length} removals=${plan.studentRemovals?.length ?? 0} structural=${plan.structural?.length ?? 0} inputUntouched=${inputUntouched} changed=${changed} undoExact=${eq(u.workbook, before)} diff=${firstDiff(before, u.workbook)}`);
  return { c, before };
}

const w = () => demo('6A').wb;
await commitUndo('attendance+MDM+SMS (fresh day, appends MDM row)', 'Ravi Kumar aur Seeta absent hain. Total 38 present. Mid day meal 38. Ravi Kumar ke parents ko message bhejo', w());
await commitUndo('marks', 'Unit Test 2 Maths marks: Ravi Kumar 18, Seeta 20, Arjun absent', w());
await commitUndo('diary new row', 'Period 3 Class 6A: Fractions chapter complete kiya, 38 present', w());
await commitUndo('remove student', 'Sita Devi ka naam register se hatao', w());
await commitUndo('add student', 'Add student Rohit Sharma roll 41 phone 9876543210', w());
await commitUndo('ambiguity resolved then commit', 'Ravi absent', w(), [(s, p) => applyFix(s, { type: 'resolveName', key: p.ambiguities[0].key, choice: p.ambiguities[0].candidates[1].key })]);

// Two commits, undo in LIFO order
{
  const wb0 = w();
  const before = JSON.parse(JSON.stringify(wb0));
  const o1 = await turn('Ravi Kumar absent, MDM 39', { wb: wb0 });
  if (o1.kind !== 'staged') throw new Error();
  const c1 = applyPlan(wb0, o1.plan, 'c1', NOW);
  const o2 = await turn('Ravi Kumar present, Sita absent, MDM 38', { wb: c1.workbook });
  if (o2.kind !== 'staged') throw new Error(o2.kind);
  const c2 = applyPlan(c1.workbook, o2.plan, 'c2', NOW);
  const u2 = applyUndo(c2.workbook, c2.undo);
  const u1 = applyUndo(u2.workbook, c1.undo);
  console.log(`two commits LIFO: after undo2 == after c1? ${eq(u2.workbook, c1.workbook)}; after undo1 == original? ${eq(u1.workbook, before)} diff=${firstDiff(before, u1.workbook)}`);
  // out-of-order undo (c1 while c2 is still applied): what happens?
  const bad = applyUndo(c2.workbook, c1.undo);
  const att = bad.workbook.sheets[0].rows.slice(0, 3).map((r) => `${r.Student_Name}:${r.Status}`);
  console.log('out-of-order undo of c1 on top of c2 (store only exposes LIFO):', att.join(', '));
}

// Removal of two students + appended rows in the same commit (index interplay)
{
  const wb0 = w();
  const before = JSON.parse(JSON.stringify(wb0));
  const o = await turn('Remove student roll 3 and remove student roll 5', { wb: wb0 });
  if (o.kind === 'staged') {
    const c = applyPlan(wb0, o.plan, 'c', NOW);
    const u = applyUndo(c.workbook, c.undo);
    console.log(`remove 2 students: removals=${o.plan.studentRemovals?.map((r) => r.name)} rowsAfter=${c.workbook.sheets[0].rows.length} undoExact=${eq(u.workbook, before)} diff=${firstDiff(before, u.workbook)}`);
  } else console.log('remove 2 students:', o.kind);
}

// Structural + setCell via plan built from an intent directly (LLM path), then undo
{
  const wb0 = w();
  const before = JSON.parse(JSON.stringify(wb0));
  const intent: any = { language: 'en', classLabel: null, absentees: ['Ravi Kumar'], presentNames: [], allPresent: false, presentCount: null, absentCount: null, mdmCount: null, marks: null, diary: null, smsTargets: [], smsAllAbsent: false, unparsed: [],
    edits: [{ op: 'addColumn', sheet: 'Attendance', column: 'Fees' }, { op: 'setCell', sheet: 'Attendance', row: 'Sita Devi', column: 'Fees', value: '500' }, { op: 'renameColumn', sheet: 'Marks_PMR', column: 'English_UT2', newName: 'Eng_UT2' }] };
  const plan = buildPlan({ intent, resolutions: {}, smsEdits: {} }, wb0, { now: NOW, smsLang: 'auto' });
  const c = applyPlan(wb0, plan, 'c', NOW);
  const fees = c.workbook.sheets[0].rows.find((r) => r.Student_Name === 'Sita Devi')!.Fees;
  const ravi = c.workbook.sheets[0].rows[0].Status;
  const u = applyUndo(c.workbook, c.undo);
  console.log(`structural+setCell+attendance: Sita.Fees=${fees} Ravi=${ravi} renamed=${c.workbook.sheets[2].columns.includes('Eng_UT2')} undoExact=${eq(u.workbook, before)} diff=${firstDiff(before, u.workbook)}`);
}

// Removal + structural in same commit: snapshot restore order
{
  const wb0 = w();
  const before = JSON.parse(JSON.stringify(wb0));
  const intent: any = { language: 'en', classLabel: null, absentees: [], presentNames: [], allPresent: false, presentCount: null, absentCount: null, mdmCount: null, marks: null, diary: null, smsTargets: [], smsAllAbsent: false, unparsed: [],
    removeStudents: [{ name: 'Sita Devi' }], edits: [{ op: 'addColumn', sheet: 'Attendance', column: 'Fees' }] };
  const plan = buildPlan({ intent, resolutions: {}, smsEdits: {} }, wb0, { now: NOW, smsLang: 'auto' });
  const c = applyPlan(wb0, plan, 'c', NOW);
  const u = applyUndo(c.workbook, c.undo);
  console.log(`removal+addColumn: rowsAfter=${c.workbook.sheets[0].rows.length} cols=${c.workbook.sheets[0].columns.length} undoExact=${eq(u.workbook, before)} diff=${firstDiff(before, u.workbook)}`);
}

// Dated attendance: back-fill a past date, commit, record history, undo, record history
{
  const d = demo('6A');
  const past = '2026-12-03';
  const wbPast = hydrateDay(d.wb, d.history, past);
  const histBefore = JSON.parse(JSON.stringify(d.history));
  const before = JSON.parse(JSON.stringify(wbPast));
  const o = await turn('Sita Devi absent, MDM 37', { wb: wbPast, date: past });
  if (o.kind !== 'staged') throw new Error(o.kind);
  const mdmRow = o.plan.mutations.filter((m) => m.sheet === 'MDM_Log').map((m) => `${m.rowLabel}:${m.column}:${m.oldValue}->${m.newValue}${m.isNewRow ? '(new)' : ''}`);
  const c = applyPlan(wbPast, o.plan, 'c', o.at);
  const hist1 = recordDay(d.history, c.workbook, past);
  const u = applyUndo(c.workbook, c.undo);
  const hist2 = recordDay(hist1, u.workbook, past);
  console.log(`past date ${past}: MDM muts=${mdmRow.join('; ')} | Sita in history after commit=${hist1[past]['Sita Devi']} | undoExact=${eq(u.workbook, before)} historyRestored=${eq(hist2, histBefore)}`);
  // Status column Last_Updated stamp uses back-filled date?
  const stamp = o.plan.mutations.find((m) => m.column === 'Last_Updated')?.newValue;
  console.log('  Last_Updated stamp for back-fill:', stamp);
}

// Multi-class: split -> plan each -> commit each -> undo each
{
  const t = '6A mein Ravi Kumar aur Seeta absent, 38 present, MDM 38. 3B mein Aarav aur Diya absent, 30 present, MDM 30';
  const books: Record<string, Workbook> = { '6A': demo('6A').wb, '3B': demo('3B').wb };
  const before = JSON.parse(JSON.stringify(books));
  const segs = splitByClass(t, ['6A', '3B']);
  const commits: { label: string; undo: UndoRecord; wb: Workbook }[] = [];
  for (const s of segs) {
    const r = await runPipeline({ transcript: s.text, workbook: books[s.label], noiseDb: 30, confidence: null, groqKey: '', groqModel: '', online: true, now: NOW });
    if (r.kind !== 'staged') { console.log('multi seg not staged', s); continue; }
    const p = buildPlan({ intent: r.intent, resolutions: {}, smsEdits: {} }, books[s.label], { now: NOW, smsLang: 'auto' });
    const c = applyPlan(books[s.label], p, 'm', NOW);
    commits.push({ label: s.label, undo: c.undo, wb: c.workbook });
    console.log(`multi ${s.label}: absent=${p.stats.absentNames} blockers=${p.blockers} muts=${p.mutations.length}`);
  }
  const ok = commits.every((c) => eq(applyUndo(c.wb, c.undo).workbook, before[c.label]));
  console.log('multi-class undo exact for every class:', ok);
}

// Multi-class edge: class label inside a mark or ordinary words
for (const t of ['Maths marks: Ravi Kumar 6 a grade, Sita 3 b', 'Class 6A: Ravi absent. Note: 3B ke bacche bhi aaj aaye', '6A aur 3B dono mein sab present']) {
  console.log('split', JSON.stringify(t), '->', JSON.stringify(splitByClass(t, ['6A', '3B'])));
}
