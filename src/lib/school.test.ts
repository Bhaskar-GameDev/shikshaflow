import { describe, expect, it } from 'vitest';
import { DEMO_CLASSES, buildDemoHistory, buildDemoReading, buildDemoWorkbook } from '../data/demoClasses';
import { toISODate } from './dates';
import { spokenSchool } from './phrases';
import { schoolTotals, summarizeClass } from './school';

const NOW = new Date(2026, 10, 28, 9, 30);
const today = toISODate(NOW);
const [c6, c3] = DEMO_CLASSES;

describe('headteacher view', () => {
  const wb6 = buildDemoWorkbook('6A', c6.names, NOW);
  const h6 = buildDemoHistory('6A', c6.names, NOW);
  const marked6 = { ...h6, [today]: Object.fromEntries(c6.names.map((n) => [n, n === 'Ravi Kumar' || n === 'Sita Devi' ? 'Absent' : 'Present'])) } as typeof h6;
  wb6.sheets[1].rows.push({ Date: today, Class: '6A', Total_Present: 38, MDM_Count: 38, Status: 'Logged' });
  const s6 = summarizeClass('6A', wb6, marked6, buildDemoReading('6A', NOW), today);
  const s3 = summarizeClass('3B', buildDemoWorkbook('3B', c3.names, NOW), buildDemoHistory('3B', c3.names, NOW), [], today);

  it('summarises a class whose roll call is done', () => {
    expect(s6).toMatchObject({ roster: 40, marked: true, present: 38, absent: 2, meals: 38 });
    expect(s6.absentNames).toEqual(['Ravi Kumar', 'Sita Devi']);
    expect(s6.risks[0]).toMatchObject({ name: 'Ravi Kumar' });
  });

  it('flags a class whose roll call is missing, even though its register still has old marks', () => {
    expect(s3).toMatchObject({ roster: 32, marked: false, present: 0, meals: null });
  });

  it('adds up the school and reads it out', () => {
    const t = schoolTotals([s6, s3]);
    expect(t).toMatchObject({ classes: 2, students: 72, present: 38, absent: 2, meals: 38, notMarked: ['3B'] });
    expect(spokenSchool([s6, s3], t.needAttention, 'hi').text).toContain('कक्षा 3B: हाज़िरी अभी नहीं ली गई।');
  });
});
