import { describe, expect, it } from 'vitest';
import { inspectWorkbook } from '../agent/schema';
import type { Workbook } from '../types';
import { applyMapping, mappingNeedsReview, mappingProblem, suggestMapping } from './importMapping';

const wb = (sheets: Workbook['sheets']): Workbook => ({ fileName: 'r.xlsx', classLabel: '5A', isDemo: false, sheets });

describe('import column mapping (SF-18)', () => {
  it('a ShikshaFlow-shaped file needs no review and comes through unchanged', () => {
    const file = wb([{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Parent_Phone', 'Status', 'Last_Updated'], rows: [{ Roll_No: '01', Student_Name: 'Ravi Kumar', Parent_Phone: '9876543210', Status: '', Last_Updated: '' }] }]);
    const m = suggestMapping(file)!;
    expect(m).toEqual({ sheet: 'Attendance', columns: { name: 'Student_Name', roll: 'Roll_No', phone: 'Parent_Phone', status: 'Status' } });
    expect(mappingNeedsReview(file, m)).toBe(false);
    expect(applyMapping(file, m)).toEqual(file);
  });

  it('a school file with its own headers is renamed to the standard columns, keeping every value', () => {
    const file = wb([
      { name: 'Sheet1', columns: ['Sr', 'Pupil Name', 'Father Mobile', 'Village'], rows: [{ Sr: '01', 'Pupil Name': 'Ravi Kumar', 'Father Mobile': '9876543210', Village: 'Rampur' }, { Sr: '02', 'Pupil Name': 'Sita Devi', 'Father Mobile': '9876500000', Village: 'Sitapur' }] },
    ]);
    const m = suggestMapping(file)!;
    expect(m.columns).toEqual({ name: 'Pupil Name', roll: 'Sr', phone: 'Father Mobile', status: '' });
    expect(mappingNeedsReview(file, m)).toBe(true);
    const out = applyMapping(file, m);
    expect(out.sheets[0].columns).toEqual(['Roll_No', 'Student_Name', 'Parent_Phone', 'Village', 'Status', 'Last_Updated']);
    expect(out.sheets[0].rows[1]).toEqual({ Roll_No: '02', Student_Name: 'Sita Devi', Parent_Phone: '9876500000', Village: 'Sitapur', Status: '', Last_Updated: '' });
    expect(inspectWorkbook(out).attendance?.name).toBe('Sheet1');
  });

  it('Hindi headers are mapped, and missing roll numbers are filled in file order', () => {
    const file = wb([{ name: 'रजिस्टर', columns: ['छात्र का नाम', 'मोबाइल'], rows: [{ 'छात्र का नाम': 'रवि', मोबाइल: '9876543210' }, { 'छात्र का नाम': 'सीता', मोबाइल: '' }] }]);
    const m = suggestMapping(file)!;
    expect(m.columns.name).toBe('छात्र का नाम');
    expect(m.columns.phone).toBe('मोबाइल');
    const out = applyMapping(file, m);
    expect(out.sheets[0].rows.map((r) => [r.Roll_No, r.Student_Name])).toEqual([['01', 'रवि'], ['02', 'सीता']]);
  });

  it('the teacher can correct a wrong guess, and a clash keeps the other column under a new name', () => {
    const file = wb([{ name: 'List', columns: ['Name', 'Student_Name', 'Phone'], rows: [{ Name: 'Ravi Kumar', Student_Name: 'R. Kumar (old)', Phone: '9' }] }]);
    const out = applyMapping(file, { sheet: 'List', columns: { name: 'Name', roll: '', phone: 'Phone', status: '' } });
    expect(out.sheets[0].rows[0].Student_Name).toBe('Ravi Kumar');
    expect(out.sheets[0].rows[0].Student_Name_in_file).toBe('R. Kumar (old)');
    expect(out.sheets[0].rows[0].Parent_Phone).toBe('9');
  });

  it('a field set to "not in this file" is not filled from a column with the standard name', () => {
    const file = wb([{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Status'], rows: [{ Roll_No: '01', Student_Name: 'Ravi', Status: 'TC issued' }] }]);
    const out = applyMapping(file, { sheet: 'Attendance', columns: { name: 'Student_Name', roll: 'Roll_No', phone: '', status: '' } });
    expect(out.sheets[0].rows[0].Status).toBe('');
    expect(out.sheets[0].rows[0].Status_in_file).toBe('TC issued');
  });

  it('refuses a mapping with no name column or one column used twice', () => {
    expect(mappingProblem({ sheet: 'S', columns: { name: '', roll: 'A', phone: '', status: '' } })).toMatch(/student names/);
    expect(mappingProblem({ sheet: 'S', columns: { name: 'A', roll: 'A', phone: '', status: '' } })).toMatch(/two things/);
    expect(mappingProblem({ sheet: 'S', columns: { name: 'A', roll: 'B', phone: '', status: '' } })).toBeNull();
  });

  it('a marks tab gets the same name and roll column names', () => {
    const file = wb([
      { name: 'Attendance', columns: ['Roll', 'Name', 'Status'], rows: [{ Roll: '01', Name: 'Ravi', Status: '' }] },
      { name: 'Marks', columns: ['Roll', 'Name', 'Maths', 'Max'], rows: [{ Roll: '01', Name: 'Ravi', Maths: 18, Max: 20 }] },
    ]);
    const out = applyMapping(file, suggestMapping(file)!);
    expect(out.sheets[1].columns).toEqual(['Roll_No', 'Student_Name', 'Maths', 'Max']);
  });
});
