import { describe, expect, it } from 'vitest';
import type { Row } from '../types';
import { deleteRowWarning, deleteTabWarning, demoLoadWarning, markAllPresentImpact, removeColumnWarning } from './confirmText';

const row = (name: string, status: string | null): Row => ({ Roll_No: 1, Student_Name: name, Status: status });

describe('"Mark all Present" asks before wiping absences (SF-28)', () => {
  it('no question when nobody is marked Absent (only unmarked students get filled in)', () => {
    expect(markAllPresentImpact([row('Asha', 'Present'), row('Bala', ''), row('Chitra', null)], 'today')).toBeNull();
    expect(markAllPresentImpact([], 'today')).toBeNull();
  });
  it('names the absent students and counts the unmarked ones', () => {
    const impact = markAllPresentImpact([row('Asha', 'Absent'), row('Bala', 'A'), row('Chitra', ''), row('Dev', 'Present')], 'today')!;
    expect(impact.overwritten).toEqual(['Asha', 'Bala']);
    expect(impact.unmarked).toBe(1);
    expect(impact.body).toContain('2 students are marked Absent for today: Asha and Bala.');
    expect(impact.body).toContain('changes all 2 to Present');
    expect(impact.body).toContain('1 unmarked student will also be marked Present.');
  });
  it('one absent student, past date', () => {
    const impact = markAllPresentImpact([row('Asha', 'Absent'), row('Bala', 'Present')], '27-11-2026')!;
    expect(impact.body).toContain('1 student is marked Absent for 27-11-2026: Asha.');
    expect(impact.body).toContain('changes this student to Present');
    expect(impact.body).not.toContain('unmarked');
  });
  it('a long list is cut short with a count', () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(`Student ${i + 1}`, 'Absent'));
    expect(markAllPresentImpact(rows, 'today')!.body).toContain('Student 6 and 3 more.');
  });
  it('any other saved status (Leave, Late) also asks, without calling it Absent', () => {
    const impact = markAllPresentImpact([row('Asha', 'Leave'), row('Bala', 'Absent')], 'today')!;
    expect(impact.overwritten).toEqual(['Asha', 'Bala']);
    expect(impact.body).toContain('2 students have a status other than Present');
  });
  it('blank rows are ignored', () => {
    expect(markAllPresentImpact([row('', 'Absent'), row('  ', 'Absent')], 'today')).toBeNull();
  });
});

describe('"Load demo classes" asks before replacing classes (SF-28)', () => {
  it('no question on an empty phone', () => {
    expect(demoLoadWarning([], ['6A', '3B'])).toBeNull();
  });
  it('says which classes are overwritten and which disappear', () => {
    const text = demoLoadWarning(['6A', '3B', '4C', '5D'], ['6A', '3B'])!;
    expect(text).toContain('Class 6A and 3B will be replaced with made-up sample students');
    expect(text).toContain('Class 4C and 5D will disappear from the class list.');
    expect(text).toContain('Download as Excel');
  });
  it('classes with other names are still warned about', () => {
    const text = demoLoadWarning(['7B'], ['6A', '3B'])!;
    expect(text).not.toContain('will be replaced');
    expect(text).toContain('Class 7B will disappear from the class list.');
  });
  it('uses the real demo class names by default', () => {
    expect(demoLoadWarning(['6A'])).toContain('Class 6A will be replaced');
  });
});

describe('Excel view: deleting a row, column or tab asks only when data would be lost (SF-28)', () => {
  it('an empty row is deleted without a question', () => {
    expect(deleteRowWarning('Attendance', { Roll_No: null, Student_Name: '', Status: null }, 3)).toBeNull();
    expect(deleteRowWarning('Attendance', { Student_ID: 'S-abc', Student_Name: ' ' }, 3)).toBeNull();
    expect(deleteRowWarning('Attendance', undefined, 3)).toBeNull();
  });
  it('a row with a student names the student and shows what is in the row', () => {
    const q = deleteRowWarning('Attendance', { Roll_No: 7, Student_Name: 'Sita Devi', Status: 'Absent', Student_ID: 'S-1' }, 6)!;
    expect(q.title).toBe("Delete Sita Devi's row?");
    expect(q.body).toContain('row 7 from Attendance (Roll No: 7, Status: Absent)');
    expect(q.body).not.toContain('S-1');
  });
  it('a row without a name is named by its number', () => {
    expect(deleteRowWarning('MDM_Log', { Date: '2026-12-01', MDM_Count: 38 }, 0)!.title).toBe('Delete row 1?');
  });
  const sheet = { name: 'Fees', columns: ['Student_Name', 'Amount', 'Notes'], rows: [{ Student_Name: 'Asha', Amount: 200, Notes: null }, { Student_Name: 'Bala', Amount: 150, Notes: '' }] };
  it('an empty column is removed without a question; a filled one says how many values go', () => {
    expect(removeColumnWarning(sheet, 'Notes')).toBeNull();
    expect(removeColumnWarning(sheet, 'Amount')!.body).toContain('2 rows have a value in "Amount" in Fees');
  });
  it('an empty tab is deleted without a question; a tab with rows says how many', () => {
    expect(deleteTabWarning({ ...sheet, rows: [] })).toBeNull();
    expect(deleteTabWarning(sheet)!.body).toContain('Fees has 2 rows');
  });
});
