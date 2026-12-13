import { fixturePipeline } from '../test/fixturePipeline';
import { describe, expect, it } from 'vitest';
import { runTurn, type TurnOutcome as TurnResult } from './turn';
import { applyPlan } from './commit';
import { DEMO_CLASSES, buildDemoHistory, buildDemoWorkbook } from '../data/demoClasses';
import { toISODate } from '../lib/dates';
import { hydrateDay } from '../lib/dayAttendance';
import { asStored } from '../lib/studentHistory';
import type { Workbook } from '../types';

/**
 * Real teacher commands against the real 40-student (6A) and 32-student (3B) demo registers,
 * through the same runTurn the app uses, with no AI key (the on-device parser).
 *
 * The rule these cases protect: a command may only be saved with one tap or one spoken "ok"
 * when it says exactly what will happen. Anything the agent is unsure about - a name it had to
 * guess, a word it could not place, a different day, a change to marks already saved - must
 * stop and ask (blockers > 0) instead of writing a guess.
 */

const NOW = new Date(2026, 11, 7, 9, 30); // Monday 07-12-2026, before any roll call today
const TODAY = toISODate(NOW);

function demo(label: '6A' | '3B'): { wb: Workbook; history: ReturnType<typeof buildDemoHistory> } {
  const c = DEMO_CLASSES.find((x) => x.label === label)!;
  const history = buildDemoHistory(label, c.names, NOW);
  return { wb: hydrateDay(buildDemoWorkbook(label, c.names, NOW), asStored(history), TODAY), history };
}

async function say(transcript: string, label: '6A' | '3B' = '6A', wb?: Workbook): Promise<TurnResult> {
  const d = demo(label);
  return runTurn({
    transcript,
    workbook: wb ?? d.wb,
    date: TODAY,
    history: d.history,
    staged: null,
    signal: null,
    confidence: null,
    groqKey: '',
    groqModel: 'llama-3.3-70b-versatile',
    geminiKey: '',
    online: true,
    smsLang: 'auto',
    now: NOW,
  }, fixturePipeline);
}

const statusWrites = (r: TurnResult, value: RegExp): string[] =>
  r.kind === 'staged'
    ? r.plan.mutations
        .filter((m) => m.sheet === 'Attendance' && m.column === 'Status' && value.test(String(m.newValue)))
        .map((m) => m.rowLabel.replace(/^Roll \d+ · /, ''))
    : [];
const absentWrites = (r: TurnResult): string[] => statusWrites(r, /absent/i);
const presentWrites = (r: TurnResult): string[] => statusWrites(r, /present/i);
const blockers = (r: TurnResult): number => (r.kind === 'staged' ? r.plan.blockers : 0);
const mdmWrite = (r: TurnResult): unknown =>
  r.kind === 'staged' ? r.plan.mutations.find((m) => m.sheet === 'MDM_Log' && m.column === 'MDM_Count')?.newValue : undefined;

/** Staged, nothing to resolve, and exactly these students marked absent. */
function expectSaves(r: TurnResult, absent: string[]): void {
  expect(r.kind, 'should be staged').toBe('staged');
  expect(blockers(r), 'should need no extra decision').toBe(0);
  expect(absentWrites(r).sort()).toEqual([...absent].sort());
}

/** Nothing can be saved until the teacher answers or acknowledges something. */
function expectAsks(r: TurnResult): void {
  const asks = (r.kind === 'staged' && r.plan.blockers > 0) || r.kind === 'question';
  expect(asks, `expected a question, got ${r.kind}${r.kind === 'staged' ? ` writing ${absentWrites(r).join(', ')}` : ''}`).toBe(true);
}

describe('names the agent knows', () => {
  it.each([
    ['Ravi Kumar absent', ['Ravi Kumar']],
    ['Sita absent hai', ['Sita Devi']],
    ['Seeta aur Arjun nahi aaye', ['Sita Devi', 'Arjun Reddy']],
    ['Laxmi Priya absent', ['Lakshmi Priya']],
    ['Ravi Kumar aaj nahi hai', ['Ravi Kumar']],
    ['6A mein Ravi Kumar absent', ['Ravi Kumar']],
  ])('%s', async (cmd, absent) => {
    const r = await say(cmd);
    expectSaves(r, absent);
    expect(presentWrites(r)).toHaveLength(40 - absent.length);
  });

  it.each(['sab present hain', 'andaru vacharu', 'Everyone is present today'])('all present: %s', async (cmd) => {
    const r = await say(cmd);
    expectSaves(r, []);
    expect(presentWrites(r)).toHaveLength(40);
  });
});

describe('negation means the opposite of absent (SF-01)', () => {
  it.each([
    ['Ravi Kumar absent nahi hai', 'Ravi Kumar'],
    ['Ravi Kumar absent nahi hai, aaya hai', 'Ravi Kumar'],
    ['Arjun absent ledu', 'Arjun Reddy'],
    ['Meena absent nahin hai wo present hai', 'Meena Kumari'],
    ['Kiran Rao absent tha lekin ab aa gaya', 'Kiran Rao'],
    ['Sita is not absent', 'Sita Devi'],
  ])('%s', async (cmd, name) => {
    const r = await say(cmd);
    expect(absentWrites(r)).toEqual([]);
    expect(presentWrites(r)).toContain(name);
    expect(blockers(r)).toBe(0);
  });
});

describe('"everyone except" marks the named students absent (SF-02)', () => {
  it.each([
    ['All present except Ravi Kumar', ['Ravi Kumar']],
    ['everyone present except Ravi Kumar and Sita Devi', ['Ravi Kumar', 'Sita Devi']],
    ['Sita Devi ko chhod ke sab present', ['Sita Devi']],
    ['Arjun Reddy tappa andaru vacharu', ['Arjun Reddy']],
    ['Ravi Kumar ke siwa sab present', ['Ravi Kumar']],
  ])('%s', async (cmd, absent) => {
    const r = await say(cmd);
    expectSaves(r, absent);
    expect(presentWrites(r)).toHaveLength(40 - absent.length);
  });
});

describe('names that are not in the register are asked about, never guessed (SF-05)', () => {
  it.each(['Ramesh absent', 'Rajesh absent', 'Deepa absent', 'Kiran Kumar absent', 'Kumar absent', 'Ravi absent', 'Lakshmi absent'])(
    '6A: %s',
    async (cmd) => expectAsks(await say(cmd)),
  );

  it('"Kiran Kumar absent" does not mark Kiran Rao (or Ravi Kumar)', async () => {
    const r = await say('Kiran Kumar absent');
    expectAsks(r);
    expect(r.kind === 'staged' ? r.plan.ambiguities.map((a) => a.spoken) : []).toEqual(['Kiran Kumar']);
  });

  it('3B has no Ravi: "Ravi Kumar absent" does not become Naveen Kumar', async () => {
    const r = await say('Ravi Kumar absent', '3B');
    expectAsks(r);
  });
});

describe('another day is never written to today (SF-06)', () => {
  it.each(['kal Ravi Kumar absent tha', 'yesterday Sita was absent', 'ninna Meena raledu', 'parso Arjun nahi aaya tha'])(
    '%s',
    async (cmd) => expectAsks(await say(cmd)),
  );

  it.each(['Was Ravi Kumar absent yesterday?', 'How many were absent yesterday', 'kal kaun absent tha'])(
    'a question is answered, not saved: %s',
    async (cmd) => {
      const r = await say(cmd);
      expect(r.kind).toBe('answer');
    },
  );
});

describe('removing a student needs an explicit request and an explicit yes (SF-07)', () => {
  it('"delete Ravi\'s maths mark" does not remove Ravi', async () => {
    const r = await say('Ravi Kumar ka Maths mark delete karo');
    expect(r.kind === 'staged' ? (r.plan.studentRemovals ?? []) : []).toEqual([]);
  });

  it('"remove Ravi Kumar from the class" stages the removal but waits for a yes', async () => {
    const r = await say('Ravi Kumar ko class se hatao');
    expect(r.kind).toBe('staged');
    if (r.kind !== 'staged') return;
    expect(r.plan.studentRemovals?.map((s) => s.name)).toEqual(['Ravi Kumar']);
    expect(r.plan.blockers).toBeGreaterThan(0);
  });
});

describe('roll numbers and number words (SF-22)', () => {
  it('Roll number 5 absent -> Meena Kumari (roll 05)', async () => expectSaves(await say('Roll number 5 absent'), ['Meena Kumari']));
  it('roll 12 aur roll 14 absent', async () => expectSaves(await say('roll 12 aur roll 14 absent'), ['Karthik Naik', 'Rahul Verma']));

  it.each([
    ['sab present, MDM chalees', 40],
    ['sab present, MDM adtees', 38],
    ['sab present, MDM tees', 30],
    ['andaru vacharu, MDM muppai enimidi', 38],
    ['sab present, MDM thirty eight', 38],
  ])('%s', async (cmd, mdm) => {
    const r = await say(cmd);
    expect(mdmWrite(r)).toBe(mdm);
    expect(blockers(r)).toBe(0);
  });
});

describe('guardrails that must stop a one-tap save (SF-19)', () => {
  it('MDM above the number of students on the roll', async () => expectAsks(await say('MDM 50')));
  it('a command for another class', async () => expectAsks(await say('Class 3B: Ravi Kumar absent')));
});

describe('marks', () => {
  it('Maths UT2 marks Sita 15 saves', async () => {
    const r = await say('Maths UT2 marks Sita 15');
    expect(r.kind).toBe('staged');
    expect(blockers(r)).toBe(0);
  });
  it('a spoken maximum that differs from the column maximum is asked about', async () => {
    expectAsks(await say('Maths UT2 marks Sita 15 out of 25'));
  });
});

describe('later commands the same day (SF-08)', () => {
  async function afterFirstRollCall(): Promise<Workbook> {
    const r = await say('Arjun aur Meena absent');
    expect(r.kind).toBe('staged');
    if (r.kind !== 'staged') throw new Error('not staged');
    return applyPlan(demo('6A').wb, r.plan, 'first-roll-call', NOW).workbook;
  }

  it('naming one more absentee changes only that student', async () => {
    const wb = await afterFirstRollCall();
    const r = await say('Sita absent', '6A', wb);
    expectSaves(r, ['Sita Devi']);
    expect(presentWrites(r)).toEqual([]);
  });

  it('a head-count that would quietly undo saved absences asks first', async () => {
    const wb = await afterFirstRollCall();
    const r = await say('Ravi Teja absent, 39 present', '6A', wb);
    expectAsks(r);
  });
});
