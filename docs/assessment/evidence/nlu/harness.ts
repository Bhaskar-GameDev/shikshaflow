// Shared harness: real runTurn/buildPlan/applyPlan/applyUndo against the real demo workbooks.
import { runTurn } from '/home/user/shikshaflow/src/agent/turn';
import { applyPlan, applyUndo } from '/home/user/shikshaflow/src/agent/commit';
import { DEMO_CLASSES, buildDemoWorkbook, buildDemoHistory } from '/home/user/shikshaflow/src/data/demoClasses';
import { toISODate } from '/home/user/shikshaflow/src/lib/dates';
import { hydrateDay } from '/home/user/shikshaflow/src/lib/dayAttendance';
import type { Workbook } from '/home/user/shikshaflow/src/types';
import type { StagedState } from '/home/user/shikshaflow/src/agent/types';

export const NOW = new Date(2026, 11, 7, 9, 30); // Monday 07-12-2026
export const TODAY = toISODate(NOW);

export function demo(label: '6A' | '3B' = '6A'): { wb: Workbook; history: ReturnType<typeof buildDemoHistory> } {
  const c = DEMO_CLASSES.find((x) => x.label === label)!;
  const history = buildDemoHistory(label, c.names, NOW);
  const wb = hydrateDay(buildDemoWorkbook(label, c.names, NOW), history, TODAY);
  return { wb, history };
}

export interface RunOpts {
  wb?: Workbook;
  label?: '6A' | '3B';
  staged?: StagedState | null;
  noiseDb?: number;
  confidence?: number | null;
  geminiKey?: string;
  groqKey?: string;
  online?: boolean;
  date?: string;
}

export async function turn(transcript: string, o: RunOpts = {}) {
  const d = demo(o.label ?? '6A');
  const wb = o.wb ?? d.wb;
  return runTurn({
    transcript,
    workbook: wb,
    date: o.date ?? TODAY,
    history: d.history,
    staged: o.staged ?? null,
    noiseDb: o.noiseDb ?? 30,
    confidence: o.confidence ?? null,
    groqKey: o.groqKey ?? '',
    groqModel: 'llama-3.3-70b-versatile',
    geminiKey: o.geminiKey ?? '',
    online: o.online ?? true,
    smsLang: 'auto',
    now: NOW,
  });
}

/** Compact one-line description of what would be written. */
export function describe(out: Awaited<ReturnType<typeof turn>>): string {
  if (out.kind !== 'staged') {
    const extra =
      out.kind === 'answer' ? ` ${out.answer.title}` : out.kind === 'question' ? ` Q:${out.prompt}` : out.kind === 'kept' ? ` ${out.message.slice(0, 80)}` : '';
    return `[${out.kind}]${extra}`;
  }
  const p = out.plan;
  const i = out.staged.intent;
  const absentWrites = p.mutations.filter((m) => m.column === 'Status' && m.sheet === 'Attendance' && /absent/i.test(String(m.newValue))).map((m) => m.rowLabel.replace(/^Roll \d+ · /, ''));
  const presentWrites = p.mutations.filter((m) => m.column === 'Status' && m.sheet === 'Attendance' && /present/i.test(String(m.newValue))).length;
  const other = p.mutations
    .filter((m) => m.sheet !== 'Attendance' || (m.column !== 'Status' && m.column !== 'Last_Updated'))
    .filter((m) => !m.derived)
    .map((m) => `${m.sheet}.${m.column}[${m.rowLabel.replace(/^Roll \d+ · /, '')}]=${JSON.stringify(m.newValue)}`);
  const warns = p.warnings.filter((w) => w.tone !== 'info').map((w) => `${w.blocking ? 'BLOCK' : 'warn'}:${w.title}`);
  const amb = p.ambiguities.map((a) => `AMB:${a.spoken}->${a.candidates.map((c) => c.label).join('|')}`);
  const rem = (p.studentRemovals ?? []).map((r) => `REMOVE:${r.name}`);
  return [
    `[staged src=${out.staged.source}]`,
    absentWrites.length ? `ABSENT=${absentWrites.join(',')}` : '',
    presentWrites ? `PRESENTx${presentWrites}` : '',
    other.join(' '),
    rem.join(' '),
    p.smsDrafts.length ? `SMS=${p.smsDrafts.map((s) => s.studentName).join(',')}` : '',
    amb.join(' '),
    warns.join(' | '),
    `blockers=${p.blockers}`,
    i.unparsed.length ? `unparsed=${JSON.stringify(i.unparsed)}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export { applyPlan, applyUndo };
