import { describe, expect, it } from 'vitest';
import type { AttendanceHistory, Row } from '../types';
import { attendanceRegister, maxMarksRange, reportDates, rowMaxMarks, subjectStats } from './reports';

describe('Reports: attendance register (SF-43)', () => {
  const students = [{ roll: '1', name: 'Asha' }, { roll: '2', name: 'Bala' }];
  const history: AttendanceHistory = {
    '2026-12-01': { Asha: 'Present', Bala: 'Absent' },
    '2026-12-02': { Asha: 'Present', Bala: 'Present' },
    '2026-12-03': { Asha: 'Absent', Bala: '' },
    // Future days: a wrong clock or an imported sheet. They are not attendance yet.
    '2026-12-04': { Asha: 'Absent', Bala: 'Absent' },
    '2027-01-10': { Asha: 'Absent', Bala: 'Absent' },
  };

  it('counts only days up to and including today', () => {
    expect(reportDates(history, '2026-12-03')).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(reportDates(history, '2026-11-30')).toEqual([]);
    const [asha, bala] = attendanceRegister(students, history, '2026-12-03');
    expect(asha).toMatchObject({ present: 2, absent: 1, total: 3, pctLabel: '67', band: 'low' });
    expect(bala).toMatchObject({ present: 1, absent: 1, total: 2, pctLabel: '50', band: 'low' });
  });
  it('today itself counts', () => {
    expect(attendanceRegister(students, history, '2026-12-04')[0]).toMatchObject({ present: 2, absent: 2, pctLabel: '50' });
  });
  it('a student with nothing recorded has no percentage', () => {
    expect(attendanceRegister([{ roll: '3', name: 'Chitra' }], history, '2026-12-03')[0]).toMatchObject({ total: 0, pct: null, pctLabel: null, band: null });
  });
  it('74.5% gets the amber band and reads 74.5, 49.5% gets the red band and reads 49.5', () => {
    const many = (present: number, total: number): AttendanceHistory => {
      const h: AttendanceHistory = {};
      for (let i = 0; i < total; i++) h[`2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`] = { Asha: i < present ? 'Present' : 'Absent' };
      return h;
    };
    expect(attendanceRegister([students[0]], many(149, 200), '2026-12-31')[0]).toMatchObject({ pct: 74.5, pctLabel: '74.5', band: 'low' });
    expect(attendanceRegister([students[0]], many(99, 200), '2026-12-31')[0]).toMatchObject({ pct: 49.5, pctLabel: '49.5', band: 'poor' });
    expect(attendanceRegister([students[0]], many(150, 200), '2026-12-31')[0]).toMatchObject({ pctLabel: '75', band: 'good' });
  });
});

describe('Reports: marks use each row\'s own max marks (SF-43)', () => {
  const rows: Row[] = [
    { Roll_No: 1, Student_Name: 'Asha', Max_Marks: 20, Maths: 8 }, // 8 / 20 = 40% -> pass
    { Roll_No: 2, Student_Name: 'Bala', Max_Marks: 50, Maths: 12 }, // 12 / 50 = 24% -> fail (passed when judged against row 1's 20)
    { Roll_No: 3, Student_Name: 'Chitra', Max_Marks: 50, Maths: '18' }, // 18 / 50 = 36% -> pass
    { Roll_No: 4, Student_Name: 'Dev', Max_Marks: 50, Maths: 'AB' },
    { Roll_No: 5, Student_Name: 'Esha', Max_Marks: 50, Maths: null },
  ];

  it('pass rate is judged row by row', () => {
    const [maths] = subjectStats(rows, ['Maths']);
    expect(maths).toMatchObject({ col: 'Maths', count: 3, abCount: 1, passRate: '67%', high: 18, low: 8, avg: '12.7' });
  });
  it('row 1 having a larger max does not fail everyone else', () => {
    const r: Row[] = [
      { Student_Name: 'Asha', Max_Marks: 100, Maths: 40 },
      { Student_Name: 'Bala', Max_Marks: 20, Maths: 10 },
      { Student_Name: 'Chitra', Max_Marks: 20, Maths: 6 },
    ];
    expect(subjectStats(r, ['Maths'])[0].passRate).toBe('67%'); // 40/100 pass, 10/20 pass, 6/20 fail
  });
  it('an empty or bad Max_Marks cell falls back to 20', () => {
    expect(rowMaxMarks({ Max_Marks: null })).toBe(20);
    expect(rowMaxMarks({ Max_Marks: '' })).toBe(20);
    expect(rowMaxMarks({ Max_Marks: 'x' })).toBe(20);
    expect(rowMaxMarks({ Max_Marks: 0 })).toBe(20);
    expect(rowMaxMarks({ Max_Marks: '25' })).toBe(25);
  });
  it('reports the range of max marks for the heading', () => {
    expect(maxMarksRange(rows)).toEqual({ min: 20, max: 50 });
    expect(maxMarksRange([])).toEqual({ min: 20, max: 20 });
  });
  it('a subject with no numbers shows dashes', () => {
    expect(subjectStats(rows, ['Science'])[0]).toMatchObject({ count: 0, avg: '—', high: '—', low: '—', passRate: '—' });
  });
});
