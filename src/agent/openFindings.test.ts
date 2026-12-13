import { fixturePipeline } from '../test/fixturePipeline';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import { DEMO_CLASSES, buildDemoHistory, buildDemoWorkbook } from '../data/demoClasses';
import { toISODate } from '../lib/dates';
import { hydrateDay } from '../lib/dayAttendance';
import { asStored } from '../lib/studentHistory';
import type { Workbook } from '../types';
import { parseLocal, detectCommand, detectLanguage } from './localParser';
import { splitByClass } from './multiClass';
import { runPipeline } from './pipeline';
import { buildPlan } from './planner';
import { detectRegisterQuery } from './query';
import { inspectWorkbook, monthInTabName } from './schema';
import { romanize } from './translit';
import { nextStaged, runTurn, type TurnOutcome } from './turn';
import type { StagedState } from './types';
import { checkAgainstTranscript } from './verify';

/**
 * Regression tests for the findings that were still open after Phase 3 of the technical
 * assessment: SF-21 (AI answer vs. what was said), SF-23 (which attendance tab), SF-26 (Hindi and
 * Telugu script on this phone), SF-32 (spoken corrections), SF-41 (two classes in one sentence)
 * and the parser parts of SF-44.
 */

const NOW = new Date(2026, 11, 7, 9, 30);
const TODAY = toISODate(NOW);

function demo6A(): { wb: Workbook; history: ReturnType<typeof buildDemoHistory> } {
  const c = DEMO_CLASSES[0];
  const history = buildDemoHistory('6A', c.names, NOW);
  return { wb: hydrateDay(buildDemoWorkbook('6A', c.names, NOW), asStored(history), TODAY), history };
}

type Keys = { geminiKey?: string };
class Session {
  staged: StagedState | null = null;
  private d = demo6A();
  constructor(private keys: Keys = {}) {}
  get wb(): Workbook {
    return this.d.wb;
  }
  async say(transcript: string): Promise<TurnOutcome> {
    const outcome = await runTurn({
      transcript, workbook: this.d.wb, date: TODAY, history: this.d.history, staged: this.staged, signal: null, confidence: null,
      groqKey: '', groqModel: 'test-model', geminiKey: this.keys.geminiKey ?? '', online: true, smsLang: 'auto', now: NOW,
    }, fixturePipeline);
    this.staged = nextStaged(this.staged, outcome);
    return outcome;
  }
}

const absent = (r: TurnOutcome): string[] =>
  r.kind === 'staged' ? r.plan.mutations.filter((m) => m.column === 'Status' && /absent/i.test(String(m.newValue))).map((m) => m.rowLabel.replace(/^Roll \d+ · /, '')).sort() : [];
const blockers = (r: TurnOutcome): number => (r.kind === 'staged' ? r.plan.blockers : -1);

const EMPTY = {
  language: 'en', classLabel: null, absentees: [], presentNames: [], allPresent: false, presentCount: null, absentCount: null,
  mdmCount: null, marks: null, diary: null, smsTargets: [], smsAllAbsent: false,
};
function mockGemini(reply: Record<string, unknown>, delayMs = 0): void {
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ...EMPTY, ...reply }) }] } }] }), { status: 200 });
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe('SF-26: Hindi and Telugu script are read on this phone', () => {
  it.each([
    ['रवि नहीं आया', 'ravi nahin aaya'],
    ['रवि कुमार और सीता देवी अनुपस्थित हैं', 'ravi kumar aur sita devi anupasthit hain'],
    ['कल रवि एब्सेंट था', 'kal ravi absent tha'],
    ['रोल नंबर ५ अनुपस्थित', 'roll number 5 anupasthit'],
    ['आज पंद्रह बच्चे उपस्थित', 'aaj 15 bachche upasthit'],
    ['రవి రాలేదు', 'ravi raaledu'],
    ['అందరూ వచ్చారు', 'andaru vacharu'],
    ['ముప్పై ఎనిమిది మంది ప్రెజెంట్', 'muppai enimidi mandi present'],
  ])('%s -> %s', (native, roman) => {
    expect(romanize(native)).toBe(roman);
  });

  it('leaves Roman text exactly as it was', () => {
    expect(romanize('Ravi Kumar absent, MDM 38')).toBe('Ravi Kumar absent, MDM 38');
  });

  it('takes the language from the script', () => {
    expect(detectLanguage('रवि नहीं आया')).toBe('hi');
    expect(detectLanguage('రవి రాలేదు')).toBe('te');
  });

  it.each([
    ['रवि कुमार नहीं आया', ['Ravi Kumar']],
    ['सीता देवी और अर्जुन रेड्डी अनुपस्थित हैं', ['Arjun Reddy', 'Sita Devi']],
    ['मीना कुमारी एब्सेंट है', ['Meena Kumari']],
    ['రవి కుమార్ రాలేదు', ['Ravi Kumar']],
    ['మీనా కుమారి మరియు కిరణ్ రావు ఆబ్సెంట్', ['Kiran Rao', 'Meena Kumari']],
  ])('%s marks exactly the students named', async (cmd, names) => {
    const r = await new Session().say(cmd);
    expect(r.kind).toBe('staged');
    expect(blockers(r)).toBe(0);
    expect(absent(r)).toEqual(names);
  });

  it('negation and exceptions keep their meaning in native script', async () => {
    // "Ravi Kumar is not absent" must not mark him absent.
    expect(absent(await new Session().say('रवि कुमार absent नहीं है'))).toEqual([]);
    const except = await new Session().say('रवि कुमार को छोड़कर सब प्रेजेंट');
    expect(absent(except)).toEqual(['Ravi Kumar']);
    const te = await new Session().say('రవి కుమార్ తప్ప అందరూ వచ్చారు');
    expect(absent(te)).toEqual(['Ravi Kumar']);
  });

  it('a day word in native script still stops and asks', async () => {
    const r = await new Session().say('कल रवि कुमार एब्सेंट था');
    expect(blockers(r)).toBeGreaterThan(0);
  });

  it('control words and questions work in native script', () => {
    expect(detectCommand('कन्फर्म')).toBe('confirm');
    expect(detectCommand('हाँ ठीक है')).toBe('confirm');
    expect(detectCommand('అవును')).toBe('confirm');
    expect(detectCommand('रद्द करो')).toBe('cancel');
    expect(detectRegisterQuery('कल कौन absent था?', NOW)?.day).toBe('yesterday');
  });

  it('a name the register does not have is still asked about, never guessed', async () => {
    const r = await new Session().say('विक्रम सिंह अनुपस्थित');
    expect(absent(r)).not.toContain('Rakesh Singh');
    expect(r.kind === 'staged' ? r.plan.blockers : 1).toBeGreaterThan(0);
  });
});

describe('SF-32: a spoken correction replaces, it does not add', () => {
  it('"Sita nahi, Pooja absent" swaps Sita for Pooja', async () => {
    const s = new Session();
    expect(absent(await s.say('Sita Devi absent'))).toEqual(['Sita Devi']);
    const r = await s.say('Sita nahi, Pooja absent');
    expect(r.kind).toBe('staged');
    expect(absent(r)).toEqual(['Pooja Sharma']);
  });

  it.each(['Sita nahi, Pooja', 'not Sita, Pooja Sharma', 'Sita ki jagah Pooja', 'instead of Sita, Pooja Sharma', 'सीता नहीं, पूजा'])('"%s" gives Pooja the place Sita had', async (fix) => {
    const s = new Session();
    await s.say('Sita Devi aur Arjun Reddy absent');
    const r = await s.say(fix);
    expect(absent(r)).toEqual(['Arjun Reddy', 'Pooja Sharma']);
  });

  it('a mark moves to the replacement student', async () => {
    const s = new Session();
    await s.say('Maths UT2 marks: Sita Devi 18');
    const r = await s.say('Sita nahi, Pooja Sharma');
    const marks = r.kind === 'staged' ? r.plan.mutations.filter((m) => m.column === 'Maths_UT2').map((m) => [m.rowLabel.replace(/^Roll \d+ · /, ''), m.newValue]) : [];
    expect(marks).toEqual([['Pooja Sharma', 18]]);
  });

  it('"nahi hai" / "nahi aaya" about someone in the preview is still an absence, not a withdrawal', async () => {
    const s = new Session();
    await s.say('Sita Devi absent');
    const r = await s.say('aur Arjun Reddy nahi aaya');
    expect(absent(r)).toEqual(['Arjun Reddy', 'Sita Devi']);
    const again = await s.say('also Sita nahi hai');
    expect(absent(again)).toContain('Sita Devi');
  });

  it('a name that is not in the preview is not treated as a withdrawal', async () => {
    const s = new Session();
    await s.say('Sita Devi absent');
    const r = await s.say('Meena nahi, Pooja absent');
    // Not a clear follow-up: it must not silently drop Sita or guess.
    expect(r.kind === 'staged' && r.plan.blockers === 0 && absent(r).join() === 'Pooja Sharma').toBe(false);
  });
});

describe('SF-21: an AI answer is checked against what was said', () => {
  it('lists students, numbers, removals and edits nobody said', () => {
    const base = { ...parseLocal('') };
    const c = checkAgainstTranscript(
      { ...base, absentees: ['Ravi Kumar', 'Imran Khan'], mdmCount: 31, removeStudents: [{ name: 'Sita Devi' }], updateStudents: [{ name: 'Ravi Kumar', phone: '9999999999' }], edits: [{ op: 'removeColumn', sheet: 'Attendance', column: 'Parent_Phone' }] },
      'Ravi absent, MDM 38',
    );
    expect(c.unverified.join(' | ')).toContain('Imran Khan');
    expect(c.unverified.join(' | ')).not.toContain('Marked absent: Ravi Kumar');
    expect(c.unverified.join(' | ')).toContain('Meal count 31');
    expect(c.unverified.join(' | ')).toContain('Removing Sita Devi');
    expect(c.unverified.join(' | ')).toContain('9999999999');
    expect(c.unverified.join(' | ')).toContain('Deleting the column');
  });

  it('accepts what really was said: spelling variants, number words, native script, roll numbers', () => {
    const base = { ...parseLocal('') };
    expect(checkAgainstTranscript({ ...base, absentees: ['Sita Devi', 'Lakshmi'] }, 'Seeta aur Laxmi nahi aaye').unverified).toEqual([]);
    expect(checkAgainstTranscript({ ...base, presentCount: 38, mdmCount: 15 }, 'thirty eight present, MDM pandrah').unverified).toEqual([]);
    expect(checkAgainstTranscript({ ...base, absentees: ['Ravi Kumar'] }, 'रवि कुमार नहीं आया').unverified).toEqual([]);
    expect(checkAgainstTranscript({ ...base, absentees: ['roll#12'] }, 'roll number 12 absent').unverified).toEqual([]);
    expect(checkAgainstTranscript({ ...base, removeStudents: [{ name: 'Ravi Kumar' }] }, 'Ravi Kumar ko register se hatao').unverified).toEqual([]);
    expect(checkAgainstTranscript({ ...base, updateStudents: [{ name: 'Ravi Kumar', phone: '9876543210' }] }, 'Ravi Kumar ka phone 98765 43210 kar do').unverified).toEqual([]);
  });

  it('a follow-up may refer to students already in the preview', () => {
    const base = { ...parseLocal('') };
    const delta = { ...base, turn: 'correct' as const, marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 16 }] } };
    expect(checkAgainstTranscript(delta, 'Sorry, make that 16', ['Marks Maths UT2: Ravi Kumar = 18']).unverified).toEqual([]);
    expect(checkAgainstTranscript(delta, 'Sorry, make that 16', []).unverified.length).toBe(1);
  });

  it('"Ravi absent" answered with three removals cannot be saved by one "confirm"', async () => {
    mockGemini({ absentees: ['Ravi Kumar'], removeStudents: [{ name: 'Sita Devi' }, { name: 'Arjun Reddy' }, { name: 'Imran Khan' }] });
    const s = new Session({ geminiKey: 'k' });
    const r = await s.say('Ravi Kumar absent');
    expect(r.kind).toBe('staged');
    if (r.kind !== 'staged') return;
    const w = r.plan.warnings.find((x) => x.id.startsWith('unverified|'));
    expect(w?.blocking).toBe(true);
    expect(w?.message).toContain('Removing Sita Devi, Arjun Reddy, Imran Khan');
    expect(r.trace.some((t) => t.id === 'verify' && t.status === 'warn')).toBe(true);
    // Saying yes to this one warning does not also wave through the removals' own warnings.
    const yes = w!.fixes.find((f) => f.fix.type === 'acknowledge')!;
    const after = buildPlan({ ...s.staged!, acknowledged: [(yes.fix as { id: string }).id] }, s.wb, { now: NOW, smsLang: 'auto' });
    expect(after.blockers).toBeGreaterThan(0);
  });

  it('an honest AI answer passes with no extra question', async () => {
    mockGemini({ absentees: ['Ravi Kumar', 'Sita'], mdmCount: 38 });
    const r = await new Session({ geminiKey: 'k' }).say('Ravi Kumar aur Sita absent, MDM 38');
    expect(r.kind === 'staged' && r.plan.warnings.some((x) => x.id.startsWith('unverified|'))).toBe(false);
    expect(absent(r)).toEqual(['Ravi Kumar', 'Sita Devi']);
  });
});

describe('SF-23: the attendance tab for this month is used', () => {
  const twoTabs = (names: string[]): Workbook => {
    const wb = createDefaultWorkbook('7C');
    const att = wb.sheets[0];
    return { ...wb, sheets: [...names.map((name) => ({ ...att, name, rows: att.rows.map((r) => ({ ...r })) })), ...wb.sheets.slice(1)] };
  };

  it('reads the month out of a tab name', () => {
    expect(monthInTabName('Attendance_Nov')).toBe(10);
    expect(monthInTabName('Hajri December 2026')).toBe(11);
    expect(monthInTabName('Attendance')).toBeNull();
    expect(monthInTabName('Marks_PMR')).toBeNull();
    expect(monthInTabName('May2026')).toBe(4);
  });

  it('prefers this month, then a tab with no month, and never an old month just because it is first', () => {
    const dec = new Date(2026, 11, 7);
    expect(inspectWorkbook(twoTabs(['Attendance_Nov', 'Attendance']), dec).attendance?.name).toBe('Attendance');
    expect(inspectWorkbook(twoTabs(['Attendance_Nov', 'Attendance_Dec']), dec).attendance?.name).toBe('Attendance_Dec');
    expect(inspectWorkbook(twoTabs(['Attendance', 'Attendance_Dec']), dec).attendance?.name).toBe('Attendance_Dec');
    expect(inspectWorkbook(twoTabs(['Attendance_Oct', 'Attendance_Nov']), dec).attendance?.name).toBe('Attendance_Oct');
    expect(inspectWorkbook(twoTabs(['Attendance']), dec).attendance?.name).toBe('Attendance');
  });
});

describe('SF-41: two classes named together share what was said', () => {
  const labels = ['6A', '3B', '7C'];
  it('"6A aur 3B dono mein sab present" covers both classes', () => {
    const segs = splitByClass('6A aur 3B dono mein sab present', labels);
    expect(segs.map((s) => s.label)).toEqual(['6A', '3B']);
    for (const s of segs) expect(parseLocal(s.text).allPresent).toBe(true);
  });
  it('works when the classes come last, and in Devanagari', () => {
    for (const s of splitByClass('sab present 6A aur 3B mein', labels)) expect(parseLocal(s.text).allPresent).toBe(true);
    expect(splitByClass('6A और 3B दोनों में सब उपस्थित', labels).length).toBe(2);
  });
  it('separate instructions per class are left alone', () => {
    expect(splitByClass('6A mein Ravi absent, 3B mein Aarav absent', labels)).toEqual([
      { label: '6A', text: '6A mein Ravi absent' },
      { label: '3B', text: '3B mein Aarav absent' },
    ]);
  });
  it('a question about two classes reaches each class as a question', () => {
    const segs = splitByClass('6A aur 3B mein kaun absent tha kal?', labels);
    expect(segs.length).toBe(2);
    for (const s of segs) expect(detectRegisterQuery(s.text, NOW)?.day).toBe('yesterday');
  });
});

describe('SF-44: parser odds and ends', () => {
  it.each([
    ['Today I taught fractions in period 3', 'Fractions', 3],
    ['Fractions padhaya period 2 mein', 'Fractions', 2],
    ['Completed chapter 4, homework given', 'Chapter 4 - completed', null],
    ['We covered addition of decimals today', 'Addition of decimals', null],
  ])('diary: %s', (cmd, topic, period) => {
    const d = parseLocal(cmd).diary;
    expect(d?.topic).toBe(topic);
    expect(d?.period).toBe(period);
  });

  it('"remove Ravi Kumar\'s absent" means present and removes nobody', async () => {
    const i = parseLocal("Remove Ravi Kumar's absent mark", { rosterNames: DEMO_CLASSES[0].names, nameTokens: new Set(['ravi', 'kumar']), subjectHints: [] });
    expect(i.removeStudents).toEqual([]);
    expect(i.presentNames).toEqual(['ravi kumar']);
    expect(parseLocal('Ravi Kumar ka absent hatao').presentNames).toEqual(['ravi kumar']);
    // A real removal is still a removal.
    expect(parseLocal('Ravi Kumar ko register se hatao', { rosterNames: DEMO_CLASSES[0].names, nameTokens: new Set(), subjectHints: [] }).removeStudents?.length).toBe(1);
  });

  it('a slow AI brain times out without staging an update', async () => {
    mockGemini({ absentees: ['Ravi Kumar'] }, 400);
    const d = demo6A();
    const r = await runPipeline({ transcript: 'Ravi Kumar absent', workbook: d.wb, signal: null, confidence: null, groqKey: '', groqModel: 'm', geminiKey: 'k', online: true, now: NOW, aiBudgetMs: 50 });
    expect(r).toMatchObject({ kind: 'unavailable', notice: expect.stringContaining('took too long') });
  });
});
