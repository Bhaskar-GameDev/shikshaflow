import { DEMO_NOISY_SIGNAL } from './demoScenarios';
import { describe, expect, it } from 'vitest';
import { assessSignal, buildParserContext, buildPlan, inspectWorkbook, parseLocal, splitByClass } from '../agent';
import { DEMO_CLASSES, buildDemoWorkbook } from './demoClasses';
import { DEMO_SCENARIOS } from './demoScenarios';

const NOW = new Date(2026, 10, 28, 9, 30);
const wb = buildDemoWorkbook('6A', DEMO_CLASSES[0].names, NOW);
const ctx = buildParserContext(wb, inspectWorkbook(wb));
const planFor = (id: string) => {
  const s = DEMO_SCENARIOS.find((x) => x.id === id)!;
  const intent = parseLocal(s.transcript, ctx);
  return buildPlan({ intent, resolutions: {}, smsEdits: {} }, wb, { now: NOW, smsLang: 'auto' });
};

describe('demo scenarios against demo class 6A', () => {
  it('Hinglish: 2 absent, 38 present, 38 meals, 1 Hindi SMS, nothing to resolve', () => {
    const p = planFor('hinglish');
    expect(p.blockers).toBe(0);
    expect(p.warnings.filter((w) => w.tone !== 'info')).toEqual([]);
    expect(p.stats).toMatchObject({ attendance: true, roster: 40, present: 38, absent: 2, mdm: 38 });
    expect(p.stats.absentNames.sort()).toEqual(['Ravi Kumar', 'Sita Devi']);
    expect(p.smsDrafts).toHaveLength(1);
    expect(p.smsDrafts[0]).toMatchObject({ studentName: 'Ravi Kumar', lang: 'hi' });
  });

  it('Tenglish: Arjun and Meena absent, 37 meals, Telugu SMS for Arjun', () => {
    const p = planFor('tenglish');
    expect(p.blockers).toBe(0);
    expect(p.stats).toMatchObject({ present: 38, absent: 2, mdm: 37 });
    expect(p.stats.absentNames.sort()).toEqual(['Arjun Reddy', 'Meena Kumari']);
    expect(p.smsDrafts.map((d) => [d.studentName, d.lang])).toEqual([['Arjun Reddy', 'te']]);
  });

  it('Which Ravi?: asks between Ravi Kumar and Ravi Teja', () => {
    const p = planFor('which-ravi');
    expect(p.ambiguities).toHaveLength(1);
    expect(p.ambiguities[0].candidates.map((c) => c.label)).toEqual(['Ravi Kumar (Roll 01)', 'Ravi Teja (Roll 02)']);
  });

  it('Noisy class: rejected by the noise gate', () => {
    const s = DEMO_SCENARIOS.find((x) => x.id === 'noisy')!;
    expect(assessSignal(s.transcript, DEMO_NOISY_SIGNAL, null).ok).toBe(false);
  });

  it('Multi-grade: splits into 6A and 3B, each planned against its own register', () => {
    const s = DEMO_SCENARIOS.find((x) => x.id === 'multi-grade')!;
    const segs = splitByClass(s.transcript, ['6A', '3B']);
    expect(segs.map((x) => x.label)).toEqual(['6A', '3B']);
    const wb3 = buildDemoWorkbook('3B', DEMO_CLASSES[1].names, NOW);
    const [p6, p3] = segs.map((seg) => {
      const book = seg.label === '6A' ? wb : wb3;
      const intent = parseLocal(seg.text, buildParserContext(book, inspectWorkbook(book)));
      return buildPlan({ intent, resolutions: {}, smsEdits: {} }, book, { now: NOW, smsLang: 'auto' });
    });
    expect(p6.stats).toMatchObject({ present: 38, absent: 2, mdm: 38 });
    expect(p3.blockers).toBe(0);
    expect(p3.stats).toMatchObject({ roster: 32, present: 30, absent: 2, mdm: 30 });
    expect(p3.stats.absentNames.sort()).toEqual(['Aarav Gupta', 'Diya Verma']);
  });
});
