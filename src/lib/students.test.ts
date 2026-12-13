import { fixturePipeline } from '../test/fixturePipeline';
import { describe, expect, it } from 'vitest';
import { DEMO_CLASSES, buildDemoWorkbook } from '../data/demoClasses';
import { coreColumns } from '../agent/schema';
import { runTurn } from '../agent/turn';
import { STUDENT_ID_COL, duplicateNames, ensureStudentIds, renameInReadingChecks, renameInWorkbook } from './students';
import type { ReadingCheck } from './reading';

const c = DEMO_CLASSES.find((x) => x.label === '6A')!;
const NOW = new Date(2026, 11, 7, 9, 30);
const base = () => buildDemoWorkbook('6A', c.names, NOW);
const att = (wb: ReturnType<typeof base>) => wb.sheets.find((s) => s.name === 'Attendance')!;

describe('student identity (SF-17)', () => {
  it('gives every student a unique, permanent ID', () => {
    const wb = ensureStudentIds(base());
    const ids = att(wb).rows.map((r) => r[STUDENT_ID_COL]);
    expect(ids.every((id) => typeof id === 'string' && id.length > 4)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    // Running again changes nothing (same object back).
    expect(ensureStudentIds(wb)).toBe(wb);
  });

  it('the ID column is protected and is not taken for a marks subject', () => {
    const wb = ensureStudentIds(base());
    expect(coreColumns(att(wb))).toContain(STUDENT_ID_COL);
  });

  it('a rename moves the marks row and reading checks (attendance is stored by ID: see studentHistory.test.ts)', () => {
    const wb = renameInWorkbook(base(), [{ from: 'Sita Devi', to: 'Sita Devi Rao' }]);
    for (const tab of ['Attendance', 'Marks_PMR']) {
      const names = wb.sheets.find((s) => s.name === tab)!.rows.map((r) => r.Student_Name);
      expect(names).toContain('Sita Devi Rao');
      expect(names).not.toContain('Sita Devi');
    }
    const checks = [{ id: 'r1', student: 'Sita Devi', wpm: 40, accuracy: 0.9 } as ReadingCheck];
    expect(renameInReadingChecks(checks, [{ from: 'Sita Devi', to: 'Sita Devi Rao' }])[0].student).toBe('Sita Devi Rao');
  });

  it('finds duplicate names', () => {
    const wb = base();
    att(wb).rows[1] = { ...att(wb).rows[1], Student_Name: 'ravi kumar' };
    expect(duplicateNames(wb)).toEqual(['Ravi Kumar']);
  });

  it('voice "add student" does not add a name that is already in the class', async () => {
    const r = await runTurn({
      transcript: 'add new student Sita Devi',
      workbook: base(),
      date: '2026-12-07',
      history: {},
      staged: null,
      signal: null,
      confidence: null,
      groqKey: '',
      groqModel: 'llama-3.3-70b-versatile',
      geminiKey: '',
      online: true,
      smsLang: 'auto',
      now: NOW,
    }, fixturePipeline);
    expect(r.kind).toBe('staged');
    if (r.kind !== 'staged') return;
    expect(r.plan.mutations.filter((m) => m.column === 'Student_Name')).toEqual([]);
    expect(r.plan.warnings.map((w) => w.title)).toContain('Sita Devi is already in the class');
  });
});
