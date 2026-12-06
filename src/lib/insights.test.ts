import { describe, expect, it } from 'vitest';
import { buildParserContext, buildPlan, inspectWorkbook, parseLocal } from '../agent';
import { DEMO_CLASSES, buildDemoHistory, buildDemoReading, buildDemoWorkbook } from '../data/demoClasses';
import { DEMO_SCENARIOS } from '../data/demoScenarios';
import { toISODate } from './dates';
import { attendanceFor, computeRisks, parentMessage, pctText } from './insights';
import type { AttendanceHistory } from '../types';
import type { ReadingCheck } from './reading';
import { spokenPlan } from './phrases';
import { alignReading, demoReadingOf, liveStatuses, PASSAGES, scoreReading } from './reading';

const NOW = new Date(2026, 10, 28, 9, 30);
const names = DEMO_CLASSES[0].names;
const wb = buildDemoWorkbook('6A', names, NOW);
const marks = wb.sheets.find((s) => s.name === 'Marks_PMR')!;
const today = toISODate(NOW);

describe('reading check scoring', () => {
  const passage = 'The cat is on the mat.';
  it('scores a perfect reading', () => {
    expect(alignReading(passage, 'the cat is on the mat')).toEqual(Array(6).fill('correct'));
  });
  it('marks skipped words red without shifting the rest', () => {
    expect(alignReading(passage, 'the cat on the mat')).toEqual(['correct', 'correct', 'missed', 'correct', 'correct', 'correct']);
  });
  it('marks a near-miss yellow', () => {
    expect(alignReading('Ravi gives the cow some green grass', 'ravi gives the cow some green gras')[6]).not.toBe('missed');
  });
  it('computes words per minute and accuracy', () => {
    const r = scoreReading(passage, 'the cat is on the mat', 12000);
    expect(r).toMatchObject({ wpm: 30, accuracy: 1 });
  });
  it('counts "2" as the word "two" (SF-27)', () => {
    expect(alignReading('Ravi has two cows and 3 hens.', 'ravi has 2 cows and three hens')).toEqual(Array(7).fill('correct'));
  });
  it('live highlighting leaves unread words pending', () => {
    expect(liveStatuses(passage, 'the cat')).toEqual(['correct', 'correct', 'pending', 'pending', 'pending', 'pending']);
  });
  it('demo reading has a skipped word and a misread one', () => {
    const p = PASSAGES.find((x) => x.id === 'l2-farm')!.text;
    const r = scoreReading(p, demoReadingOf(p), 30000);
    expect(r.statuses.filter((s) => s === 'missed').length).toBeGreaterThanOrEqual(1);
    expect(r.accuracy).toBeGreaterThan(0.8);
  });
});

describe('needs attention', () => {
  const history = buildDemoHistory('6A', names, NOW);
  const risks = computeRisks(names, history, today, marks.rows, marks.columns, buildDemoReading('6A', NOW));
  const byName = Object.fromEntries(risks.map((r) => [r.name, r.reasons]));

  it('flags exactly the demo story students', () => {
    expect(Object.keys(byName).sort()).toEqual(['Chandu Naik', 'Ganesh Yadav', 'Imran Khan', 'Kavya Nair', 'Lokesh Goud']);
    expect(byName['Ganesh Yadav']).toContain('Absent 3 days in a row');
    expect(byName['Lokesh Goud']).toContain('Below pass in 2 subjects');
    expect(byName['Kavya Nair'][0]).toMatch(/Reading speed dropped 62 → 44/);
  });

  it('Ravi Kumar becomes a 3-day streak once today is marked absent', () => {
    expect(attendanceFor('Ravi Kumar', history, today).absentStreak).toBe(2);
    const withToday = { ...history, [today]: { ...history[Object.keys(history).sort().pop()!], 'Ravi Kumar': 'Absent' as const } };
    expect(attendanceFor('Ravi Kumar', withToday, today).absentStreak).toBe(3);
    expect(computeRisks(['Ravi Kumar'], withToday, today, [], [], [])[0].reasons[0]).toBe('Absent 3 days in a row');
  });
});

describe('attendance percentage near the 75% line (SF-43)', () => {
  /** `present` Present days then `absent` Absent days for one student, on consecutive dates. */
  const days = (present: number, absent: number): AttendanceHistory => {
    const h: AttendanceHistory = {};
    for (let i = 0; i < present + absent; i++) {
      const d = new Date(2026, 0, 1 + i);
      h[toISODate(d)] = { Asha: i < present ? 'Present' : 'Absent' };
    }
    return h;
  };
  const end = '2026-12-31';

  it('74.5% is flagged and is never shown as 75%', () => {
    const h = days(149, 51); // 149 / 200 = 74.5%
    const att = attendanceFor('Asha', h, end);
    expect(att.pct).toBe(74.5);
    expect(att.pctLabel).toBe('74.5');
    const risks = computeRisks(['Asha'], h, end, [], [], []);
    expect(risks).toHaveLength(1);
    expect(risks[0].reasons).toContain('Attendance 74.5%');
  });
  it('exactly 75% is not flagged and shows 75%', () => {
    const h = days(150, 50);
    expect(attendanceFor('Asha', h, end).pctLabel).toBe('75');
    expect(computeRisks(['Asha'], h, end, [], [], []).filter((r) => r.reasons.some((x) => x.startsWith('Attendance')))).toEqual([]);
  });
  it('74.96% is cut to 74.9, not rounded up to 75.0', () => {
    expect(pctText(74.96)).toBe('74.9');
    expect(pctText(74.99999)).toBe('74.9');
  });
  it('ordinary values stay whole numbers', () => {
    expect(pctText(74.4)).toBe('74');
    expect(pctText(75.4)).toBe('75');
    expect(pctText(66.666)).toBe('67');
    expect(pctText(100)).toBe('100');
    expect(pctText(0)).toBe('0');
  });
  it('the shown value and the flag agree for every count up to 60 days', () => {
    for (let total = 5; total <= 60; total++) {
      for (let present = 0; present <= total; present++) {
        const h = days(present, total - present);
        const att = attendanceFor('Asha', h, end);
        const flagged = computeRisks(['Asha'], h, end, [], [], []).some((r) => r.reasons.some((x) => x.startsWith('Attendance')));
        expect(flagged, `${present}/${total}`).toBe((present / total) * 100 < 75);
        expect(Number(att.pctLabel) < 75, `${present}/${total} shown as ${att.pctLabel}`).toBe(flagged);
      }
    }
  });
  it('the parent message keeps the decimal', () => {
    expect(parentMessage('Asha Rani', '6A', ['Attendance 74.5%'])).toContain('has come to school on only 74.5% of days');
  });
  it('reading accuracy just under 60% is not shown as 60%', () => {
    const check = (accuracy: number): ReadingCheck => ({ ...buildDemoReading('6A', NOW)[0], student: 'Asha', accuracy });
    expect(computeRisks(['Asha'], {}, end, [], [], [check(0.596)])[0].reasons).toContain('Reading accuracy 59.6%');
    expect(computeRisks(['Asha'], {}, end, [], [], [check(0.52)])[0].reasons).toContain('Reading accuracy 52%');
  });
  it('a future-dated day does not count', () => {
    const h: AttendanceHistory = { '2026-11-27': { Asha: 'Present' }, '2026-11-30': { Asha: 'Absent' } };
    expect(attendanceFor('Asha', h, '2026-11-28')).toMatchObject({ present: 1, absent: 0, pct: 100, pctLabel: '100' });
  });
});

describe('spoken replies in the teacher language', () => {
  const ctx = buildParserContext(wb, inspectWorkbook(wb));
  const plan = (id: string) => {
    const intent = parseLocal(DEMO_SCENARIOS.find((s) => s.id === id)!.transcript, ctx);
    return { plan: buildPlan({ intent, resolutions: {}, smsEdits: {} }, wb, { now: NOW, smsLang: 'auto' }), lang: intent.language };
  };
  it('Hinglish gets a Hindi read-back', () => {
    const { plan: p, lang } = plan('hinglish');
    expect(lang).toBe('hi');
    expect(spokenPlan(p, lang).text).toContain('38 बच्चे हाज़िर');
  });
  it('Tenglish gets a Telugu read-back with an English fallback', () => {
    const { plan: p, lang } = plan('tenglish');
    const s = spokenPlan(p, lang);
    expect(lang).toBe('te');
    expect(s.text).toContain('మంది హాజరు');
    expect(s.fallback).toMatch(/confirm/i);
  });
  it('asks "which Ravi" in Hindi', () => {
    const { plan: p } = plan('which-ravi');
    expect(spokenPlan(p, 'hi').text).toBe('कौन सा Ravi? Ravi Kumar या Ravi Teja?');
  });
});
