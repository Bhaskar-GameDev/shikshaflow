import type { AttendanceHistory, Workbook } from '../types';
import { normalizeDateCell, toISODate } from './dates';
import { computeRisks, type Risk } from './insights';
import type { ReadingCheck } from './reading';

/** One class's day at a glance, for the headteacher view. Pure. */
export interface ClassSummary {
  label: string;
  roster: number;
  /** False until today's attendance has been taken for this class. */
  marked: boolean;
  present: number;
  absent: number;
  absentNames: string[];
  /** Today's MDM_Log meal count, or null if not logged yet. */
  meals: number | null;
  risks: Risk[];
  readingChecksThisWeek: number;
}

export function summarizeClass(
  label: string,
  wb: Workbook,
  history: AttendanceHistory,
  reading: ReadingCheck[],
  today: string,
): ClassSummary {
  const att = wb.sheets.find((s) => s.name === 'Attendance');
  const names = (att?.rows ?? []).map((r) => String(r.Student_Name ?? '').trim()).filter(Boolean);
  // Today's marks come from the dated history, not the register's Status column,
  // which still holds yesterday's marks until someone takes today's roll call.
  const day = history[today];
  const statuses = names.map((n) => day?.[n] ?? '');
  const marked = statuses.some((s) => s !== '');
  const absentNames = names.filter((_, i) => statuses[i] === 'Absent');

  const mdm = wb.sheets.find((s) => s.name === 'MDM_Log');
  const mdmRow = mdm?.rows.find((r) => normalizeDateCell(r.Date ?? null) === today);
  const mealsRaw = mdmRow ? Number(mdmRow.MDM_Count) : NaN;

  const marks = wb.sheets.find((s) => s.name === 'Marks_PMR');
  const weekAgo = new Date(`${today}T00:00:00`);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const since = toISODate(weekAgo);

  return {
    label,
    roster: names.length,
    marked,
    present: statuses.filter((s) => s === 'Present').length,
    absent: absentNames.length,
    absentNames,
    meals: Number.isFinite(mealsRaw) ? mealsRaw : null,
    risks: computeRisks(names, history, today, marks?.rows ?? [], marks?.columns ?? [], reading),
    readingChecksThisWeek: reading.filter((r) => r.at.slice(0, 10) >= since).length,
  };
}

export interface SchoolTotals {
  classes: number;
  students: number;
  present: number;
  absent: number;
  meals: number;
  notMarked: string[];
  needAttention: number;
}

export function schoolTotals(summaries: ClassSummary[]): SchoolTotals {
  return {
    classes: summaries.length,
    students: summaries.reduce((n, s) => n + s.roster, 0),
    present: summaries.reduce((n, s) => n + s.present, 0),
    absent: summaries.reduce((n, s) => n + s.absent, 0),
    meals: summaries.reduce((n, s) => n + (s.meals ?? 0), 0),
    notMarked: summaries.filter((s) => !s.marked && s.roster > 0).map((s) => s.label),
    needAttention: summaries.reduce((n, s) => n + s.risks.length, 0),
  };
}
