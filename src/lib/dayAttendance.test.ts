import { describe, expect, it } from 'vitest';
import { applyPlan, applyUndo } from '../agent/commit';
import { parseLocal } from '../agent/localParser';
import { buildParserContext } from '../agent/pipeline';
import { applyFix, buildPlan } from '../agent/planner';
import { inspectWorkbook } from '../agent/schema';
import type { StagedState } from '../agent/types';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import type { AttendanceHistory, Workbook } from '../types';
import { atDate, classifyStatus, hydrateDay, recordDay, snapshotDay } from './dayAttendance';

const NAMES = ['Ravi Kumar', 'Ravi Teja', 'Sita Devi', 'Arjun Reddy', 'Meena Kumari'];
const YESTERDAY = '2026-11-27';
const TODAY = '2026-11-28';
const NOW = new Date(2026, 10, 28, 9, 30);

function register(statuses: string[] = NAMES.map(() => '')): Workbook {
  const wb = createDefaultWorkbook('6A');
  wb.sheets[0].rows = NAMES.map((n, i) => ({
    Roll_No: String(i + 1).padStart(2, '0'),
    Student_Name: n,
    Parent_Phone: `90000001${i}`,
    Status: statuses[i],
    Last_Updated: '',
  }));
  return wb;
}
const statusOf = (wb: Workbook): string[] => wb.sheets[0].rows.map((r) => String(r.Status ?? ''));
function stage(transcript: string, wb: Workbook): StagedState {
  const intent = parseLocal(transcript, buildParserContext(wb, inspectWorkbook(wb)));
  return { id: 't', transcript, intent, source: 'local', notice: null, resolutions: {}, smsEdits: {} };
}

describe('day-wise attendance: history is the source of truth', () => {
  const yesterdayMarks = ['Absent', 'Present', 'Present', 'Absent', 'Present'];
  const history: AttendanceHistory = { [YESTERDAY]: recordDay({}, register(yesterdayMarks), YESTERDAY)[YESTERDAY] };

  it('a new day opens with a blank roll call, not yesterday’s marks', () => {
    // The stored register still shows yesterday (that is how it was saved last night).
    const opened = hydrateDay(register(yesterdayMarks), history, TODAY);
    expect(statusOf(opened)).toEqual(['', '', '', '', '']);
    // ...so nothing is written to today's history until the teacher takes the roll call.
    expect(recordDay(history, opened, TODAY)[TODAY]).toBeUndefined();
    expect(recordDay(history, opened, TODAY)[YESTERDAY]).toEqual(history[YESTERDAY]);
  });

  it('opening a past day shows exactly that day’s marks', () => {
    expect(statusOf(hydrateDay(register(), history, YESTERDAY))).toEqual(yesterdayMarks);
  });

  it('keeps single-letter registers in P / A', () => {
    const letters = register(['P', 'A', 'P', 'P', 'P']);
    expect(statusOf(hydrateDay(letters, history, YESTERDAY))).toEqual(['A', 'P', 'P', 'A', 'P']);
  });

  it('records a day and removes it again when every mark is cleared (e.g. undo)', () => {
    const marked = recordDay({}, register(['Absent', 'Present', '', '', '']), TODAY);
    expect(marked[TODAY]).toEqual({ 'Ravi Kumar': 'Absent', 'Ravi Teja': 'Present', 'Sita Devi': '', 'Arjun Reddy': '', 'Meena Kumari': '' });
    expect(recordDay(marked, register(), TODAY)[TODAY]).toBeUndefined();
    expect(snapshotDay(register())).toBeNull();
  });

  it('reads the status words teachers use', () => {
    expect(['P', 'present', 'A', 'AB', 'Leave', '', 'x'].map(classifyStatus)).toEqual(['Present', 'Present', 'Absent', 'Absent', 'Absent', '', '']);
  });

  it('back-filled entries are stamped on the chosen day at the current time', () => {
    const d = atDate(YESTERDAY, NOW);
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 10, 27, 9, 30]);
  });
});

describe('first roll call of the day', () => {
  const opts = { now: NOW, smsLang: 'auto' as const };

  it('naming the absentees on a fresh day marks everyone else present', () => {
    const wb = register();
    const plan = buildPlan(stage('Sita absent', wb), wb, opts);
    const after = applyPlan(wb, plan, 'c1', NOW).workbook;
    expect(statusOf(after)).toEqual(['Present', 'Present', 'Absent', 'Present', 'Present']);
    expect(plan.warnings.some((w) => w.id === 'fresh-day')).toBe(true);
  });

  it('later commands the same day change only the students named', () => {
    const wb = register(['Present', 'Present', 'Absent', 'Present', 'Present']);
    const plan = buildPlan(stage('Arjun absent', wb), wb, opts);
    const after = applyPlan(wb, plan, 'c2', NOW).workbook;
    expect(statusOf(after)).toEqual(['Present', 'Present', 'Absent', 'Absent', 'Present']);
    expect(plan.warnings.some((w) => w.id === 'fresh-day')).toBe(false);
  });

  it('leaves both Ravis alone until "Which Ravi?" is answered', () => {
    const wb = register();
    const staged = stage('Ravi absent', wb);
    const pending = buildPlan(staged, wb, opts);
    expect(pending.ambiguities.length).toBe(1);
    expect(statusOf(applyPlan(wb, pending, 'c3', NOW).workbook).slice(0, 2)).toEqual(['', '']);
    const fix = pending.ambiguities[0].candidates.find((c) => c.label.startsWith('Ravi Teja'))!;
    const resolved = buildPlan(applyFix(staged, { type: 'resolveName', key: pending.ambiguities[0].key, choice: fix.key }), wb, opts);
    expect(statusOf(applyPlan(wb, resolved, 'c4', NOW).workbook)).toEqual(['Present', 'Absent', 'Present', 'Present', 'Present']);
  });

  it('undo of the first roll call returns the day to unmarked', () => {
    const wb = register();
    const res = applyPlan(wb, buildPlan(stage('Sita absent', wb), wb, opts), 'c5', NOW);
    const undone = applyUndo(res.workbook, res.undo).workbook;
    expect(statusOf(undone)).toEqual(['', '', '', '', '']);
    expect(recordDay({ [TODAY]: snapshotDay(res.workbook)! }, undone, TODAY)[TODAY]).toBeUndefined();
  });

  it('a back-filled day gets its own MDM row dated that day', () => {
    const wb = register();
    const past = atDate(YESTERDAY, NOW);
    const plan = buildPlan(stage('Sita absent, MDM 4', wb), wb, { now: past, smsLang: 'auto' });
    const mdm = applyPlan(wb, plan, 'c6', past).workbook.sheets.find((s) => s.name === 'MDM_Log')!;
    expect(mdm.rows.map((r) => r.Date)).toEqual([YESTERDAY]);
    expect(mdm.rows[0].MDM_Count).toBe(4);
  });
});

describe('repair of days copied before day-wise attendance', () => {
  const marks = { 'Ravi Kumar': 'Present', 'Ravi Teja': 'Absent', 'Sita Devi': 'Present', 'Arjun Reddy': 'Present', 'Meena Kumari': 'Present' } as const;
  const stamped = (day: string): Workbook => {
    const wb = register(['Present', 'Absent', 'Present', 'Present', 'Present']);
    wb.sheets[0].rows.forEach((r) => (r.Last_Updated = `${day} 14:51`));
    return wb;
  };

  it('removes a day that copies the previous day when nobody marked anything on it', async () => {
    const { repairCarriedOverDays } = await import('./dayAttendance');
    const history: AttendanceHistory = { [YESTERDAY]: { ...marks }, [TODAY]: { ...marks } };
    const r = repairCarriedOverDays(history, stamped(YESTERDAY));
    expect(r.removed).toEqual([TODAY]);
    expect(Object.keys(r.history)).toEqual([YESTERDAY]);
  });

  it('keeps an identical day when someone did mark attendance on it', async () => {
    const { repairCarriedOverDays } = await import('./dayAttendance');
    const history: AttendanceHistory = { [YESTERDAY]: { ...marks }, [TODAY]: { ...marks } };
    expect(repairCarriedOverDays(history, stamped(TODAY)).removed).toEqual([]);
  });

  it('keeps days that differ, and leaves registers without an updated column alone', async () => {
    const { repairCarriedOverDays } = await import('./dayAttendance');
    const history: AttendanceHistory = { [YESTERDAY]: { ...marks }, [TODAY]: { ...marks, 'Sita Devi': 'Absent' } };
    expect(repairCarriedOverDays(history, stamped(YESTERDAY)).removed).toEqual([]);
    const noStamp = stamped(YESTERDAY);
    noStamp.sheets[0].columns = noStamp.sheets[0].columns.filter((c) => c !== 'Last_Updated');
    expect(repairCarriedOverDays({ [YESTERDAY]: { ...marks }, [TODAY]: { ...marks } }, noStamp).removed).toEqual([]);
  });
});
