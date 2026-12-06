import type { AttendanceHistory, Row } from '../types';
import { ATTENDANCE_FLOOR, pctText } from './insights';

/** The numbers behind the Reports tab, kept out of the component so they can be checked by tests (SF-43). */

export const DEFAULT_MAX_MARKS = 20;
export const PASS_FRACTION = 0.35;
/** Cut-offs of the green / amber / red attendance pills. */
const ATTENDANCE_BANDS = [ATTENDANCE_FLOOR, 50];

/**
 * Days that count in the cumulative register: recorded days up to and including `today`.
 * A day in the future (an imported sheet, a wrong phone clock on the day it was saved) is not
 * attendance yet, and used to pull every student's percentage up or down.
 */
export function reportDates(history: AttendanceHistory, today: string): string[] {
  return Object.keys(history)
    .filter((d) => d <= today)
    .sort();
}

export interface StudentAttendanceRow {
  roll: string;
  name: string;
  present: number;
  absent: number;
  total: number;
  /** Unrounded 0..100, null when nothing is recorded. The band is decided from this. */
  pct: number | null;
  /** What to print: whole number, or one decimal when rounding would cross a band (74.5, not 75). */
  pctLabel: string | null;
  band: 'good' | 'low' | 'poor' | null;
}

export function attendanceRegister(students: { roll: string; name: string }[], history: AttendanceHistory, today: string): StudentAttendanceRow[] {
  const dates = reportDates(history, today);
  return students.map((s) => {
    let present = 0;
    let absent = 0;
    for (const date of dates) {
      const st = history[date]?.[s.name];
      if (st === 'Present') present++;
      else if (st === 'Absent') absent++;
    }
    const total = present + absent;
    const pct = total > 0 ? (present / total) * 100 : null;
    const band = pct === null ? null : pct >= ATTENDANCE_BANDS[0] ? 'good' : pct >= ATTENDANCE_BANDS[1] ? 'low' : 'poor';
    return { roll: s.roll, name: s.name, present, absent, total, pct, pctLabel: pct === null ? null : pctText(pct, ATTENDANCE_BANDS), band };
  });
}

/** A row's own Max_Marks; an empty or unusable cell falls back to 20, the same rule the student profile uses. */
export function rowMaxMarks(row: Row): number {
  const n = Number(row.Max_Marks);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_MARKS;
}

export interface SubjectStat {
  col: string;
  /** Rows with a number in this subject. */
  count: number;
  abCount: number;
  avg: string;
  high: number | '—';
  low: number | '—';
  passRate: string;
}

/**
 * Per-subject summary. Each score is judged against the max marks of its OWN row: the report used
 * to take row 1's Max_Marks for the whole class, so a class with mixed maxima (20 and 50) got a
 * wrong pass rate.
 */
export function subjectStats(rows: Row[], subjectCols: string[]): SubjectStat[] {
  return subjectCols.map((col) => {
    const scores: number[] = [];
    let passed = 0;
    let abCount = 0;
    for (const r of rows) {
      const v = r[col];
      let score: number | null = null;
      if (typeof v === 'number') score = Number.isNaN(v) ? null : v;
      else if (typeof v === 'string' && /^(ab|absent)$/i.test(v.trim())) abCount++;
      else if (v !== null && v !== undefined && v.trim() !== '' && !Number.isNaN(Number(v))) score = Number(v);
      if (score === null) continue;
      scores.push(score);
      if (score >= rowMaxMarks(r) * PASS_FRACTION) passed++;
    }
    const n = scores.length;
    return {
      col,
      count: n,
      abCount,
      avg: n > 0 ? (scores.reduce((a, b) => a + b, 0) / n).toFixed(1) : '—',
      high: n > 0 ? Math.max(...scores) : '—',
      low: n > 0 ? Math.min(...scores) : '—',
      passRate: n > 0 ? `${Math.round((passed / n) * 100)}%` : '—',
    };
  });
}

/** Lowest and highest Max_Marks in the sheet, so the heading can say "Max: 20" or "Max: 20 to 50, by student". */
export function maxMarksRange(rows: Row[]): { min: number; max: number } {
  if (rows.length === 0) return { min: DEFAULT_MAX_MARKS, max: DEFAULT_MAX_MARKS };
  const all = rows.map(rowMaxMarks);
  return { min: Math.min(...all), max: Math.max(...all) };
}
