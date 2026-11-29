import { beforeEach, describe, expect, it } from 'vitest';
import { buildParserContext, buildPlan, inspectWorkbook, parseLocal } from '../agent';
import { DEMO_CLASSES, buildDemoWorkbook } from '../data/demoClasses';
import { DEMO_SCENARIOS } from '../data/demoScenarios';
import { describePlanForAudit, getEvents, logEvent, resetAuditForTests, setAuditActor } from './audit';

const NOW = new Date(2026, 10, 28, 9, 30);
const wb = buildDemoWorkbook('6A', DEMO_CLASSES[0].names, NOW);

describe('activity log', () => {
  beforeEach(() => resetAuditForTests());

  it('describes a voice commit per student, flags absences, and keeps MDM rows off student profiles', () => {
    const intent = parseLocal(DEMO_SCENARIOS.find((s) => s.id === 'hinglish')!.transcript, buildParserContext(wb, inspectWorkbook(wb)));
    const plan = buildPlan({ intent, resolutions: {}, smsEdits: {} }, wb, { now: NOW, smsLang: 'auto' });
    const lines = describePlanForAudit(plan, 'Attendance', 'Status');
    expect(lines).toContainEqual({ text: 'Ravi Kumar: (empty) → Absent', student: 'Ravi Kumar', attendance: true });
    expect(lines).toContainEqual({ text: 'Sita Devi: (empty) → Absent', student: 'Sita Devi', attendance: true });
    const mdm = lines.find((l) => l.text.includes('MDM Count'))!;
    expect(mdm.student).toBeUndefined();
    expect(lines).toContainEqual({ text: 'SMS queued for parent of Ravi Kumar (hi)', student: 'Ravi Kumar' });
    expect(lines.some((l) => l.text.includes('Last Updated'))).toBe(false);
  });

  it('attributes events to the logged-in person, newest first', () => {
    setAuditActor("Lakshmi Ma'am", 'Teacher');
    logEvent('attendance_tap', 'Ravi Kumar marked Absent by tap', { classLabel: '6A', details: [{ text: 'Ravi Kumar: Present → Absent', student: 'Ravi Kumar', attendance: true }] });
    setAuditActor('Rao Sir', 'Headteacher');
    logEvent('export', 'Exported register');
    const [latest, first] = getEvents();
    expect(latest).toMatchObject({ actor: 'Rao Sir', action: 'export' });
    expect(first).toMatchObject({ actor: "Lakshmi Ma'am", role: 'Teacher', classLabel: '6A' });
    expect(first.at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
});
