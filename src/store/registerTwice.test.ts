import { fixturePipeline } from '../test/fixturePipeline';
import { describe, expect, it } from 'vitest';
import { applyPlan, describeUnchanged, nextStaged, runTurn } from '../agent';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import type { Workbook } from '../types';

const NOW = new Date(2026, 10, 30, 10, 0);
const TODAY = '2026-11-30';

function class5C(initialStatus: 'Present' | '' = 'Present'): Workbook {
  const wb = createDefaultWorkbook('5C');
  const names = ['Ravi Kumar', 'Sita Devi', 'Arjun Reddy'];
  wb.sheets[0].rows = names.map((name, i) => ({
    Roll_No: `0${i + 1}`,
    Student_Name: name,
    Parent_Phone: '9000000101',
    Status: initialStatus,
    Last_Updated: initialStatus ? `${TODAY} 09:00` : '',
  }));
  wb.sheets[2].rows = names.map((name, i) => ({
    Roll_No: `0${i + 1}`,
    Student_Name: name,
    Maths_UT2: null,
    Science_UT2: 10,
    English_UT2: 10,
    Max_Marks: 20,
  }));
  return wb;
}

async function turn(wb: Workbook, transcript: string, staged: Parameters<typeof runTurn>[0]['staged'] = null, now = NOW) {
  return runTurn({
    transcript,
    workbook: wb,
    date: TODAY,
    history: {},
    staged,
    signal: null,
    confidence: null,
    groqKey: '',
    groqModel: 'test',
    online: true,
    smsLang: 'auto',
    now,
  }, fixturePipeline);
}

describe('changing the register twice and verifying staged writes', () => {
  it('changing attendance twice reports the existing status and skips roll-call auto-fill', async () => {
    const fresh = class5C('');
    const first = await turn(fresh, 'Ravi Kumar absent');
    expect(first.kind).toBe('staged');
    if (first.kind !== 'staged') return;
    expect(first.plan.unchanged).toBeUndefined();
    const wb = applyPlan(fresh, first.plan, 'c1', NOW).workbook;

    const second = await turn(wb, 'Ravi Kumar absent');
    expect(second.kind).toBe('staged');
    if (second.kind === 'staged') {
      expect(second.plan.mutations).toEqual([]);
      expect(second.plan.unchanged).toEqual([
        { sheet: 'Attendance', rowLabel: 'Roll 01 · Ravi Kumar', column: 'Status', value: 'Absent' },
      ]);
      expect(describeUnchanged(second.plan)).toBe('Roll 01 · Ravi Kumar: Status is already Absent.');
    }

    const alreadyPresent = await turn(wb, 'Sita Devi present');
    expect(alreadyPresent).toMatchObject({
      kind: 'uptodate',
      detail: 'Roll 02 · Sita Devi: Status is already Present.',
    });
  });

  it('changing meals twice returns uptodate with the existing meal count', async () => {
    const wb0 = class5C();
    const first = await turn(wb0, 'MDM 3');
    expect(first.kind).toBe('staged');
    if (first.kind !== 'staged') return;
    const wb1 = applyPlan(wb0, first.plan, 'c1', NOW).workbook;

    const second = await turn(wb1, 'MDM 3');
    expect(second.kind).toBe('uptodate');
    if (second.kind === 'uptodate') {
      expect(second.detail).toBe(`${TODAY} · 5C: MDM Count is already 3.`);
    }
  });

  it('changing marks twice records the existing mark in plan.unchanged', async () => {
    const wb0 = class5C();
    const first = await turn(wb0, 'Maths UT2: Ravi Kumar 18');
    expect(first.kind).toBe('staged');
    if (first.kind !== 'staged') return;
    const wb1 = applyPlan(wb0, first.plan, 'c1', NOW).workbook;

    const second = await turn(wb1, 'Maths UT2: Ravi Kumar 18');
    expect(second.kind).toBe('staged');
    if (second.kind === 'staged') {
      expect(second.plan.mutations).toEqual([]);
      expect(second.plan.unchanged).toEqual([
        { sheet: 'Marks_PMR', rowLabel: 'Roll 01 · Ravi Kumar', column: 'Maths_UT2', value: 18 },
      ]);
      expect(describeUnchanged(second.plan)).toBe('Roll 01 · Ravi Kumar: Maths UT2 is already 18.');
    }
  });

  it('changing a student phone twice returns uptodate without staging a timestamp-only edit', async () => {
    const wb0 = class5C();
    const first = await turn(wb0, 'Ravi Kumar phone 9876543210');
    expect(first.kind).toBe('staged');
    if (first.kind !== 'staged') return;
    const wb1 = applyPlan(wb0, first.plan, 'c1', NOW).workbook;

    const later = new Date(2026, 10, 30, 10, 5);
    const second = await turn(wb1, 'Ravi Kumar phone 9876543210', null, later);
    expect(second).toMatchObject({
      kind: 'uptodate',
      detail: 'Roll 01 · Ravi Kumar: Parent Phone is already 9876543210.',
    });
  });

  it('every staged cell lands on applyPlan, and missing columns are caught by length check', async () => {
    const wb0 = class5C();
    const out = await turn(wb0, 'Ravi Kumar absent, MDM 2');
    expect(out.kind).toBe('staged');
    if (out.kind !== 'staged') return;
    const applied = applyPlan(wb0, out.plan, 'c1', NOW);
    expect(applied.undo.cells).toHaveLength(out.plan.mutations.length);

    const marksOut = await turn(wb0, 'Maths UT2: Ravi Kumar 18');
    expect(marksOut.kind).toBe('staged');
    if (marksOut.kind !== 'staged') return;
    const drifted: Workbook = {
      ...wb0,
      sheets: wb0.sheets.map((s) =>
        s.name === 'Marks_PMR' ? { ...s, columns: s.columns.filter((c) => c !== 'Maths_UT2') } : s,
      ),
    };
    const partial = applyPlan(drifted, marksOut.plan, 'c2', NOW);
    expect(partial.undo.cells.length).toBeLessThan(marksOut.plan.mutations.length);
  });

  it('removes a pending absence when the teacher corrects it back to the saved status', async () => {
    const wb = class5C();
    const first = await turn(wb, 'Ravi Kumar absent');
    expect(first.kind).toBe('staged');
    if (first.kind !== 'staged') return;

    const correction = await turn(wb, 'Sorry, Ravi Kumar is present, not absent', first.staged);
    expect(correction).toMatchObject({ kind: 'reverted', detail: 'Roll 01 · Ravi Kumar: Status is already Present.' });
    expect(nextStaged(first.staged, correction)).toBeNull();
    expect(wb.sheets[0].rows[0].Status).toBe('Present');
  });
});
