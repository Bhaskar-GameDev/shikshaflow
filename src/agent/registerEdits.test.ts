import { describe, expect, it } from 'vitest';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import type { Workbook } from '../types';
import { applyPlan, applyUndo } from './commit';
import { coerceIntent } from './groqParser';
import { buildPlan } from './planner';
import { emptyIntent, type RegisterEdit, type StagedState } from './types';

const NOW = new Date(2026, 10, 30, 10, 0);
const OPTS = { now: NOW, smsLang: 'auto' as const };

function register(): Workbook {
  const wb = createDefaultWorkbook('6A');
  wb.sheets[0].rows = ['Mohan', 'Bhai', 'In B Prithvi'].map((n, i) => ({ Roll_No: `0${i + 1}`, Student_Name: n, Parent_Phone: '9', Status: '', Last_Updated: '' }));
  return wb;
}
function staged(edits: RegisterEdit[]): StagedState {
  return { id: 't', transcript: 'x', intent: { ...emptyIntent('en'), edits }, source: 'gemini', notice: null, resolutions: {}, smsEdits: {} };
}
const att = (wb: Workbook) => wb.sheets.find((s) => s.name === 'Attendance')!;

describe('AI register edits', () => {
  it('adds a column and fills a cell in it in one command, and undo restores the tab exactly', () => {
    const wb = register();
    const plan = buildPlan(staged([
      { op: 'addColumn', sheet: 'attendance', column: 'Fees' },
      { op: 'setCell', sheet: 'Attendance', row: 'Mohan', column: 'fees', value: '500' },
    ]), wb, OPTS);
    expect(plan.structural?.map((c) => c.label)).toEqual(['Add column “Fees” to Attendance']);
    expect(plan.blockers).toBe(0);
    const res = applyPlan(wb, plan, 'c1', NOW);
    expect(att(res.workbook).columns).toContain('Fees');
    expect(att(res.workbook).rows[0].Fees).toBe(500);
    expect(att(res.workbook).rows[1].Fees).toBeNull();
    const undone = applyUndo(res.workbook, res.undo).workbook;
    expect(att(undone)).toEqual(att(wb));
  });

  it('removes and renames ordinary columns, with undo bringing the data back', () => {
    const wb = register();
    wb.sheets[0].rows[0].Parent_Phone = '9059717072';
    const plan = buildPlan(staged([{ op: 'removeColumn', sheet: 'Attendance', column: 'Parent Phone' }]), wb, OPTS);
    expect(plan.structural?.[0].label).toContain('3 filled cells will be deleted');
    const res = applyPlan(wb, plan, 'c2', NOW);
    expect(att(res.workbook).columns).not.toContain('Parent_Phone');
    expect(att(applyUndo(res.workbook, res.undo).workbook).rows[0].Parent_Phone).toBe('9059717072');

    const ren = applyPlan(wb, buildPlan(staged([{ op: 'renameColumn', sheet: 'Attendance', column: 'Last_Updated', newName: 'Updated At' }]), wb, OPTS), 'c3', NOW);
    expect(att(ren.workbook).columns).toContain('Updated_At');
  });

  it('refuses to remove or rename the columns the app depends on', () => {
    const wb = register();
    const plan = buildPlan(staged([
      { op: 'removeColumn', sheet: 'Attendance', column: 'Status' },
      { op: 'renameColumn', sheet: 'Attendance', column: 'Student_Name', newName: 'Naam' },
    ]), wb, OPTS);
    expect(plan.structural ?? []).toEqual([]);
    expect(plan.warnings.filter((w) => /can't be (removed|renamed)/.test(w.title)).length).toBe(2);
  });

  it('adds a new tab, and undo removes it again', () => {
    const wb = register();
    const res = applyPlan(wb, buildPlan(staged([{ op: 'addSheet', sheet: 'Library', columns: ['Book', 'Due Date'] }]), wb, OPTS), 'c4', NOW);
    expect(res.workbook.sheets.find((s) => s.name === 'Library')?.columns).toEqual(['Book', 'Due_Date']);
    expect(applyUndo(res.workbook, res.undo).workbook.sheets.some((s) => s.name === 'Library')).toBe(false);
  });

  it('warns about an unknown tab instead of guessing', () => {
    const plan = buildPlan(staged([{ op: 'addColumn', sheet: 'Transport', column: 'Bus' }]), register(), OPTS);
    expect(plan.structural ?? []).toEqual([]);
    expect(plan.warnings.some((w) => w.title === 'No tab called “Transport”')).toBe(true);
  });

  it('validates edits coming back from the AI', () => {
    const base = { language: 'en', classLabel: null, absentees: [], presentNames: [], allPresent: false, presentCount: null, absentCount: null, mdmCount: null, marks: null, diary: null, smsTargets: [], smsAllAbsent: false };
    const intent = coerceIntent({ ...base, edits: [{ op: 'addColumn', sheet: 'Attendance', column: 'Fees' }, { op: 'setCell', sheet: 'Attendance', row: 'Mohan', column: 'Fees', value: 500 }] }, 'en');
    expect(intent.edits).toEqual([
      { op: 'addColumn', sheet: 'Attendance', column: 'Fees' },
      { op: 'setCell', sheet: 'Attendance', row: 'Mohan', column: 'Fees', value: 500 },
    ]);
    expect(() => coerceIntent({ ...base, edits: [{ op: 'dropTable', sheet: 'Attendance' }] }, 'en')).toThrow();
  });

  it('skips an incomplete edit instead of rejecting the whole reply, and asks for the missing detail', () => {
    const base = { language: 'en', classLabel: null, absentees: [], presentNames: [], allPresent: false, presentCount: null, absentCount: null, mdmCount: null, marks: null, diary: null, smsTargets: [], smsAllAbsent: false };
    // Seen live from Gemini: a setCell with row null.
    const alone = coerceIntent({ ...base, edits: [{ op: 'setCell', sheet: 'Attendance', row: null, column: 'Fees', value: 500 }] }, 'en');
    expect(alone.edits).toEqual([]);
    expect(alone.turn).toBe('clarify');
    expect(alone.clarification).toContain('Which student or row');
    // With a valid edit beside it, the valid one is kept and the gap is reported.
    const mixed = coerceIntent({ ...base, edits: [{ op: 'addColumn', sheet: 'Attendance', column: 'Fees' }, { op: 'setCell', sheet: 'Attendance', row: null, column: 'Fees', value: 500 }] }, 'en');
    expect(mixed.edits).toEqual([{ op: 'addColumn', sheet: 'Attendance', column: 'Fees' }]);
    expect(mixed.turn).toBeUndefined();
    expect(mixed.unparsed[0]).toContain('Which student or row');
  });
});

describe('tabs and columns called by purpose, resolved from the open register', () => {
  const base = () => {
    const wb = createDefaultWorkbook('6A');
    wb.sheets[0].rows = [{ Roll_No: '01', Student_Name: 'Mohan', Parent_Phone: '9', Status: '', Last_Updated: '' }];
    return wb;
  };

  it('"marks register" means the tab whose role is marks (Marks_PMR)', () => {
    const plan = buildPlan(staged([{ op: 'addColumn', sheet: 'marks register', column: 'UT3_Science' }]), base(), OPTS);
    expect(plan.structural?.map((c) => c.label)).toEqual(['Add column “UT3_Science” to Marks_PMR']);
  });

  it('"attendance sheet" and "meal log" resolve the same way', () => {
    const plan = buildPlan(staged([
      { op: 'addColumn', sheet: 'attendance sheet', column: 'House' },
      { op: 'addColumn', sheet: 'meal log', column: 'Rice_Kg' },
    ]), base(), OPTS);
    expect(plan.structural?.map((c) => c.label)).toEqual(['Add column “House” to Attendance', 'Add column “Rice_Kg” to MDM_Log']);
  });

  it('works through the sheet\'s own words too: "daily diary register"', () => {
    const plan = buildPlan(staged([{ op: 'addColumn', sheet: 'daily diary register', column: 'Homework' }]), base(), OPTS);
    expect(plan.structural?.map((c) => c.label)).toEqual(['Add column “Homework” to Daily_Diary']);
  });

  it('"fees column" finds the Fees column', () => {
    const wb = base();
    wb.sheets[0].columns = [...wb.sheets[0].columns, 'Fees'];
    const plan = buildPlan(staged([{ op: 'setCell', sheet: 'Attendance', row: 'Mohan', column: 'fees column', value: 500 }]), wb, OPTS);
    expect(plan.mutations.some((m) => m.column === 'Fees' && m.newValue === 500)).toBe(true);
  });

  it('a name that fits no tab still warns instead of guessing', () => {
    const plan = buildPlan(staged([{ op: 'addColumn', sheet: 'transport register', column: 'Bus' }]), base(), OPTS);
    expect(plan.structural ?? []).toEqual([]);
    expect(plan.warnings.some((w) => w.title.startsWith('No tab called'))).toBe(true);
  });

  it('adding a genuinely new tab is not swallowed by the role match', () => {
    const plan = buildPlan(staged([{ op: 'addSheet', sheet: 'Homework Register', columns: ['Task'] }]), base(), OPTS);
    expect(plan.structural?.map((c) => c.op)).toEqual(['addSheet']);
  });
});
