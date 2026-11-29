import type { Plan } from '../agent';

/**
 * A deliberately conservative estimate of the paperwork time one voice commit replaces.
 * The manual baseline is: write it in the register, tally it, and re-type it into the portal.
 * The ~15 seconds the teacher spent speaking is subtracted.
 */
export const MANUAL_SECONDS = {
  attendanceMark: 18, // per student status written + re-entered in the portal
  mdmEntry: 180, // counting meal takers, kitchen register, portal entry
  parentSms: 90, // finding the number and typing a message, per parent
  mark: 20, // per test mark written + entered
  diaryEntry: 150,
  studentChange: 60, // adding / removing / updating one student across tabs
  otherCell: 10,
  speaking: 15,
} as const;

export function estimateSavedSeconds(plan: Plan, attendanceSheet: string | null, mdmSheet: string | null, marksSheet: string | null, diarySheet: string | null): number {
  let s = 0;
  const statusCells = plan.mutations.filter((m) => m.sheet === attendanceSheet && !m.derived && !m.isNewRow);
  if (plan.stats.attendance) s += Math.max(plan.stats.roster, statusCells.length) * MANUAL_SECONDS.attendanceMark;
  else s += statusCells.length * MANUAL_SECONDS.otherCell;
  if (plan.mutations.some((m) => m.sheet === mdmSheet)) s += MANUAL_SECONDS.mdmEntry;
  s += plan.mutations.filter((m) => m.sheet === marksSheet && !m.isNewRow).length * MANUAL_SECONDS.mark;
  if (plan.mutations.some((m) => m.sheet === diarySheet)) s += MANUAL_SECONDS.diaryEntry;
  s += plan.smsDrafts.length * MANUAL_SECONDS.parentSms;
  const newRows = new Set(plan.mutations.filter((m) => m.isNewRow && m.sheet === attendanceSheet).map((m) => m.rowIndex)).size;
  s += (newRows + (plan.studentRemovals?.length ?? 0)) * MANUAL_SECONDS.studentChange;
  return Math.max(0, s - MANUAL_SECONDS.speaking);
}

export function formatSaved(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
