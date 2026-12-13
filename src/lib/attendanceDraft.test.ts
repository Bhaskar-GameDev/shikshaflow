import { describe, expect, it } from 'vitest';
import { applyPlan, applyUndo } from '../agent/commit';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import type { Workbook } from '../types';
import {
  attendanceState,
  draftChangeCount,
  draftInScope,
  draftPlan,
  draftRows,
  emptyDraft,
  markRestPresent,
  mealsPlan,
  mealsRecorded,
  reviewDraft,
  setDraftMark,
} from './attendanceDraft';
import { atDate } from './dayAttendance';

const TODAY = '2026-11-30';
const YESTERDAY = '2026-11-29';
const NOW = new Date(2026, 10, 30, 9, 15);

function register(label = '6A', statuses: string[] = []): Workbook {
  const wb = createDefaultWorkbook(label);
  const names = ['Ravi Kumar', 'Sita Devi', 'Arjun Reddy', 'Meena Kumari', 'Ravi Kumar'];
  wb.sheets[0].rows = names.map((n, i) => ({ Roll_No: `0${i + 1}`, Student_Name: n, Parent_Phone: `98480000${i}${i}`, Status: statuses[i] ?? '', Last_Updated: '' }));
  return wb;
}
const statuses = (wb: Workbook): string[] => wb.sheets[0].rows.map((r) => String(r.Status ?? ''));
const mdmRows = (wb: Workbook) => wb.sheets.find((s) => s.name === 'MDM_Log')!.rows;

describe('manual attendance is a draft until saved', () => {
  it('two absentees + "mark the rest present" + one save writes the class once; Undo restores every cell', () => {
    const wb = register();
    const original = JSON.stringify(wb);
    let draft = emptyDraft('6A', TODAY);
    draft = setDraftMark(wb, draft, 0, 'Absent');
    draft = setDraftMark(wb, draft, 1, 'Absent');
    draft = markRestPresent(wb, draft);
    // Nothing has been written while drafting.
    expect(JSON.stringify(wb)).toBe(original);
    expect(attendanceState(wb).state).toBe('not-started');

    const review = reviewDraft(wb, draft);
    expect(review.absent.map((r) => r.name)).toEqual(['Ravi Kumar', 'Sita Devi']);
    expect(review.newlyPresent.map((r) => r.rowIndex)).toEqual([2, 3, 4]); // what "the rest present" changes
    expect(review.unmarked).toEqual([]);

    const plan = draftPlan(wb, draft, atDate(TODAY, NOW))!;
    const saved = applyPlan(wb, plan, 'c1', NOW);
    expect(statuses(saved.workbook)).toEqual(['Absent', 'Absent', 'Present', 'Present', 'Present']);
    expect(saved.workbook.sheets[0].rows[0].Last_Updated).toBe('2026-11-30 09:15');
    expect(attendanceState(saved.workbook)).toMatchObject({ state: 'done', present: 3, absent: 2, unmarked: 0 });
    expect(JSON.stringify(applyUndo(saved.workbook, saved.undo).workbook)).toBe(original);
  });

  it('cancelling leaves every original cell untouched', () => {
    const wb = register('6A', ['Present', 'Absent', '', '', '']);
    const original = JSON.stringify(wb);
    let draft = emptyDraft('6A', TODAY);
    draft = setDraftMark(wb, draft, 0, 'Absent');
    draft = markRestPresent(wb, draft);
    expect(draftChangeCount(wb, draft)).toBe(4);
    // Cancel = throw the draft away. The workbook was never touched.
    expect(JSON.stringify(wb)).toBe(original);
    expect(draftChangeCount(wb, emptyDraft('6A', TODAY))).toBe(0);
  });

  it('tells a saved mark from a draft mark, and tapping the saved value again removes the draft', () => {
    const wb = register('6A', ['Present', '', '', '', '']);
    let draft = setDraftMark(wb, emptyDraft('6A', TODAY), 0, 'Absent');
    let rows = draftRows(wb, draft);
    expect([rows[0].saved, rows[0].status, rows[0].changed]).toEqual(['Present', 'Absent', true]);
    expect(rows[1].changed).toBe(false);
    expect(reviewDraft(wb, draft).corrected.map((r) => `${r.name}: ${r.saved} → ${r.status}`)).toEqual(['Ravi Kumar: Present → Absent']);
    draft = setDraftMark(wb, draft, 0, 'Present');
    rows = draftRows(wb, draft);
    expect([rows[0].status, rows[0].changed]).toEqual(['Present', false]);
    expect(draftPlan(wb, draft, NOW)).toBeNull(); // nothing to save
  });

  it('distinguishes two students with the same name by roll number and phone', () => {
    const rows = draftRows(register(), null);
    expect(rows[0].detail).toBe('Roll 01 · phone ••0000');
    expect(rows[4].detail).toBe('Roll 05 · phone ••0044');
    expect(rows[1].detail).toBe('Roll 02'); // unique name: roll only
    // Marking one of them never touches the other.
    const wb = register();
    const plan = draftPlan(wb, setDraftMark(wb, emptyDraft('6A', TODAY), 4, 'Absent'), NOW)!;
    expect(statuses(applyPlan(wb, plan, 'c', NOW).workbook)).toEqual(['', '', '', '', 'Absent']);
  });

  it.each([['Present', 'Absent'], ['P', 'A']])('clears saved %s and %s marks in review, save and undo', (p, a) => {
    const wb = register('6A', [p, a]);
    let draft = setDraftMark(wb, emptyDraft('6A', TODAY), 0, '');
    draft = setDraftMark(wb, draft, 1, '');
    const review = reviewDraft(wb, draft);
    expect(review.corrected.map((r) => r.status)).toEqual(['', '']);
    expect(review.unmarked).toHaveLength(5);
    const saved = applyPlan(wb, draftPlan(wb, draft, NOW)!, 'clear', NOW);
    expect(saved.workbook.sheets[0].rows.slice(0, 2).map((r) => r.Status)).toEqual(['', '']);
    expect(attendanceState(saved.workbook)).toMatchObject({ present: 0, absent: 0, unmarked: 5 });
    expect(applyUndo(saved.workbook, saved.undo).workbook).toEqual(wb);
  });

  it('clearing an unsaved mark on a previously blank row cancels just that change', () => {
    const wb = register();
    let draft = setDraftMark(wb, emptyDraft('6A', TODAY), 0, 'Present');
    draft = setDraftMark(wb, draft, 1, 'Absent');
    draft = setDraftMark(wb, draft, 0, '');
    expect(reviewDraft(wb, draft).changes.map((r) => r.rowIndex)).toEqual([1]);
    expect(draftRows(wb, draft)[0]).toMatchObject({ status: '', changed: false });
  });

  it('a draft for another class or date is never used', () => {
    const wb = register();
    const draft = setDraftMark(wb, emptyDraft('6A', TODAY), 0, 'Absent');
    expect(draftInScope(draft, '6A', TODAY)).toBe(draft);
    expect(draftInScope(draft, '6A', YESTERDAY)).toBeNull();
    expect(draftInScope(draft, '3B', TODAY)).toBeNull();
    expect(draftInScope(null, '6A', TODAY)).toBeNull();
  });

  it('ignores a draft mark if the row now holds a different student', () => {
    const wb = register();
    const draft = setDraftMark(wb, emptyDraft('6A', TODAY), 1, 'Absent');
    wb.sheets[0].rows.splice(1, 1); // Sita removed; Arjun is now row 1
    expect(draftRows(wb, draft)[1]).toMatchObject({ name: 'Arjun Reddy', changed: false });
  });
});

describe('meals: zero is a value, "not entered" is not', () => {
  it('saves attendance and meals together in one reversible commit', () => {
    const wb = register();
    const original = JSON.stringify(wb);
    const draft = markRestPresent(wb, setDraftMark(wb, emptyDraft('6A', TODAY), 0, 'Absent'));
    const plan = draftPlan(wb, draft, atDate(TODAY, NOW), 4)!;
    expect(plan.headline).toBe('Attendance: 4 present, 1 absent · 4 meals');
    const saved = applyPlan(wb, plan, 'c', NOW);
    expect(mdmRows(saved.workbook)).toEqual([{ Date: TODAY, Class: '6A', Total_Present: 4, MDM_Count: 4, Status: expect.anything() }]);
    expect(mealsRecorded(saved.workbook, TODAY)).toBe(4);
    expect(JSON.stringify(applyUndo(saved.workbook, saved.undo).workbook)).toBe(original);
  });

  it('records zero meals and tells it apart from no entry', () => {
    const wb = register('6A', ['Present', 'Present', 'Present', 'Present', 'Present']);
    expect(mealsRecorded(wb, TODAY)).toBeNull(); // not entered
    const saved = applyPlan(wb, mealsPlan(wb, 0, atDate(TODAY, NOW)), 'c', NOW).workbook;
    expect(mealsRecorded(saved, TODAY)).toBe(0); // a recorded zero
    expect(mealsRecorded(saved, YESTERDAY)).toBeNull();
  });

  it('backfilling yesterday writes yesterday\'s meal row and leaves today alone', () => {
    let wb = register('6A', ['Present', 'Present', 'Present', 'Present', 'Present']);
    wb = applyPlan(wb, mealsPlan(wb, 5, atDate(TODAY, NOW)), 'c1', NOW).workbook;
    wb = applyPlan(wb, mealsPlan(wb, 3, atDate(YESTERDAY, NOW)), 'c2', NOW).workbook;
    expect(mealsRecorded(wb, TODAY)).toBe(5);
    expect(mealsRecorded(wb, YESTERDAY)).toBe(3);
  });

  it('a day filled in later is stamped with when it was really entered, not the register date (SF-38)', () => {
    const wb = register('6A', ['', '', '', '', '']);
    const enteredAt = new Date(2026, 11, 2, 16, 40);
    const forYesterday = atDate(YESTERDAY, NOW);
    // The meal row itself is still for the register date.
    const meals = applyPlan(wb, mealsPlan(wb, 3, forYesterday, 'auto', enteredAt), 'c1', NOW).workbook;
    const mdm = meals.sheets.find((sh) => sh.name === 'MDM_Log')!;
    expect(mdm.rows[mdm.rows.length - 1]).toMatchObject({ Date: YESTERDAY, MDM_Count: 3 });

    let draft = emptyDraft('6A', YESTERDAY);
    draft = setDraftMark(wb, draft, 0, 'Absent');
    const saved = applyPlan(wb, draftPlan(wb, draft, forYesterday, null, enteredAt)!, 'c2', NOW).workbook;
    expect(saved.sheets[0].rows[0].Last_Updated).toBe('2026-12-02 16:40');
  });
});
