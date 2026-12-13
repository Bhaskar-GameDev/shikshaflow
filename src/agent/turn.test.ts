import { fixturePipeline } from '../test/fixturePipeline';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import { buildDemoWorkbook, DEMO_CLASSES } from '../data/demoClasses';
import type { AttendanceHistory, UndoRecord, Workbook } from '../types';
import { applyPlan, applyUndo } from './commit';
import { buildSystemPrompt, coerceIntent, userMessage } from './groqParser';
import { splitByClass } from './multiClass';
import { buildPlan } from './planner';
import { nextStaged, runTurn, type TurnOutcome } from './turn';
import type { Plan, StagedState } from './types';

/**
 * Multi-turn regression tests. `Session` holds the same state the app's store holds (workbook,
 * register date, attendance history, the pending preview, the undo stack) and feeds each
 * transcript to `runTurn` exactly as the store does. The tests never hand the parser its
 * context: if the pending preview stopped reaching it, these tests fail.
 */

const NOW = new Date(2026, 10, 30, 10, 0); // Monday 30-11-2026
const TODAY = '2026-11-30';
const YESTERDAY = '2026-11-29';

type Keys = { geminiKey?: string; groqKey?: string; online?: boolean };

class Session {
  staged: StagedState | null = null;
  undo: UndoRecord[] = [];
  last: TurnOutcome | null = null;
  date = TODAY;
  history: AttendanceHistory = {};
  constructor(public workbook: Workbook, private keys: Keys = {}) {}

  async say(transcript: string, confidence: number | null = null): Promise<TurnOutcome> {
    const outcome = await runTurn({
      transcript,
      workbook: this.workbook,
      date: this.date,
      history: this.history,
      staged: this.staged,
      signal: null,
      confidence,
      groqKey: this.keys.groqKey ?? '',
      groqModel: 'test-model',
      geminiKey: this.keys.geminiKey,
      online: this.keys.online ?? true,
      smsLang: 'auto',
      now: NOW,
    }, fixturePipeline);
    this.last = outcome;
    if (outcome.kind === 'command') {
      if (outcome.command === 'confirm') this.confirm();
      else if (outcome.command === 'cancel') this.staged = null;
      else this.undoLast();
    } else {
      this.staged = nextStaged(this.staged, outcome);
    }
    return outcome;
  }
  get plan(): Plan | null {
    return this.staged ? buildPlan(this.staged, this.workbook, { now: NOW, smsLang: 'auto' }) : null;
  }
  confirm(): void {
    const plan = this.plan;
    if (!this.staged || !plan || plan.blockers > 0 || this.staged.question) throw new Error('cannot confirm');
    const res = applyPlan(this.workbook, plan, 'c', NOW);
    this.workbook = res.workbook;
    this.undo.push(res.undo);
    this.staged = null;
  }
  undoLast(): void {
    const rec = this.undo.pop();
    if (rec) this.workbook = applyUndo(this.workbook, rec).workbook;
  }
}

const demo6A = (): Workbook => buildDemoWorkbook('6A', DEMO_CLASSES[0].names, NOW);
function smallClass(): Workbook {
  const wb = createDefaultWorkbook('5C');
  const names = ['Ravi Kumar', 'Sita Devi', 'Arjun Reddy'];
  wb.sheets[0].rows = names.map((n, i) => ({ Roll_No: `0${i + 1}`, Student_Name: n, Parent_Phone: '9', Status: '', Last_Updated: '' }));
  wb.sheets[2].rows = names.map((n, i) => ({ Roll_No: `0${i + 1}`, Student_Name: n, Maths_UT2: null, Science_UT2: 10, English_UT2: 10, Max_Marks: 20 }));
  return wb;
}
const marksRow = (wb: Workbook, name: string) => wb.sheets.find((s) => s.name === 'Marks_PMR')!.rows.find((r) => r.Student_Name === name)!;
const statusOf = (wb: Workbook, name: string) => wb.sheets[0].rows.find((r) => r.Student_Name === name)!.Status;

/** A scripted Gemini: each reply is a ParsedIntent-shaped object, or a function of the request. */
const EMPTY = {
  language: 'en', classLabel: null, absentees: [], presentNames: [], allPresent: false, presentCount: null, absentCount: null,
  mdmCount: null, marks: null, diary: null, smsTargets: [], smsAllAbsent: false,
};
interface Seen { system: string; user: string }
function mockGemini(replies: Array<Record<string, unknown> | Response>): { seen: Seen[]; fetchMock: ReturnType<typeof vi.fn> } {
  const seen: Seen[] = [];
  let n = 0;
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    seen.push({ system: body.systemInstruction.parts[0].text, user: body.contents[0].parts[0].text });
    const reply = replies[Math.min(n++, replies.length - 1)];
    if (reply instanceof Response) return reply.clone();
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ...EMPTY, ...reply }) }] } }] }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { seen, fetchMock };
}

afterEach(() => vi.unstubAllGlobals());

describe('a teacher checking and correcting the daily register by voice', () => {
  it.each(['', 'Present'])('applies the spoken roll-40 exception on a register initially marked "%s"', async (initial) => {
    const { seen } = mockGemini([{ allPresent: true }]);
    const wb = demo6A();
    for (const row of wb.sheets[0].rows) row.Status = initial;
    const s = new Session(wb, { geminiKey: 'k' });
    const command = 'All are present except roll number forty.';
    const out = await s.say(command);
    expect(seen[0].user).toContain(command);
    expect(out.kind).toBe('staged');
    expect(s.plan?.stats).toMatchObject({ present: 39, absent: 1, absentNames: ['Prakash Goud'] });
    expect(s.plan?.blockers).toBe(0);
    s.confirm();
    expect(statusOf(s.workbook, 'Prakash Goud')).toBe('Absent');
    expect(s.workbook.sheets[0].rows.filter((row) => row.Status === 'Present')).toHaveLength(39);
  });

  it('keeps the preview through classroom noise, resolves by roll, and repairs a meal count before saving', async () => {
    const s = new Session(demo6A(), { online: false });
    const original = JSON.stringify(s.workbook);
    await s.say('Ravi absent, MDM 43');
    const held = s.staged;
    expect(s.plan!.ambiguities).toHaveLength(1);
    expect((await s.say('second one', 0.16)).kind).toBe('noise');
    expect(s.staged).toBe(held);
    await s.say('roll number two');
    expect(s.plan!.stats.absentNames).toEqual(['Ravi Teja']);
    expect(s.plan!.blockers).toBeGreaterThan(0);
    await s.say('use thirty nine meals');
    expect(s.plan!.stats.mdm).toBe(39);
    expect(s.plan!.blockers).toBe(0);
    expect(JSON.stringify(s.workbook)).toBe(original);
    await s.say('confirm');
    expect(statusOf(s.workbook, 'Ravi Teja')).toBe('Absent');
    const meals = await s.say('How many meals today?');
    expect(meals).toMatchObject({ kind: 'answer', answer: { text: '39 meals recorded.' } });
    await s.say('undo');
    expect(JSON.stringify(s.workbook)).toBe(original);
  });

  it('answers from saved data for the selected date, including partial marks and zero meals, without consuming a preview', async () => {
    const s = new Session(smallClass());
    s.date = YESTERDAY;
    s.history = { [YESTERDAY]: { 'Ravi Kumar': 'Absent', 'Sita Devi': '', 'Arjun Reddy': 'Present' } };
    s.workbook.sheets[1].rows.push({ Date: YESTERDAY, MDM_Count: 0, Class: '5C' });
    await s.say('MDM 2');
    const held = s.staged;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const [q, expected] of [
      ['class summary', '1 present, 1 absent, 1 unmarked. 0 meals recorded.'],
      ['kal kitne meals', '0 meals recorded.'],
      ['ninna enta mandi present', '1 present, 1 absent, 1 unmarked.'],
      ['who is still unmarked?', '1 unmarked: Sita Devi.'],
      ['was Sita Devi present yesterday?', 'No attendance mark is saved for Sita Devi on this date.'],
      ['was Ravi Kumar absent yesterday?', 'Ravi Kumar was marked absent.'],
    ]) {
      expect(await s.say(q)).toMatchObject({ kind: 'answer', source: 'local', answer: { date: YESTERDAY, text: expected } });
      expect(s.staged).toBe(held);
    }
    expect(await s.say('class summary today')).toMatchObject({ kind: 'answer', answer: { text: 'Attendance has not been recorded. Meals have not been entered.' } });
    expect(await s.say('how many meals last week')).toMatchObject({ kind: 'answer', answer: { status: 'needs-day' } });
    expect(await s.say('class summary for Class 3B')).toMatchObject({ kind: 'kept' });
    expect(s.staged).toBe(held);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['Sita absent on 31/02/2026', 'Ravi absent on 2027-01-01', 'MDM 33 tomorrow'])('asks for a valid register date for "%s" before staging', async (text) => {
    const s = new Session(smallClass());
    await s.say('MDM 2');
    const held = s.staged;
    expect(await s.say(text)).toMatchObject({ kind: 'kept', trace: expect.arrayContaining([expect.objectContaining({ id: 'date' })]) });
    expect(s.staged).toBe(held);
  });
});

describe('acceptance: correct a pending mark, then confirm and undo', () => {
  it('with the AI brain: the pending preview reaches the parser and "make that 16" revises the same entry', async () => {
    const { seen } = mockGemini([
      { turn: 'new', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 18 }] } },
      { turn: 'correct', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 16 }] } },
    ]);
    const s = new Session(demo6A(), { geminiKey: 'k' });
    const before = JSON.stringify(s.workbook);

    await s.say('Give Ravi Kumar 18 in Maths UT2.');
    expect(s.plan!.mutations.map((m) => [m.rowLabel, m.column, m.newValue])).toEqual([['Roll 01 · Ravi Kumar', 'Maths_UT2', 18]]);
    expect(JSON.stringify(s.workbook)).toBe(before); // nothing written
    expect(seen[0].system).toContain('PENDING preview: none');
    const firstId = s.staged!.id;

    await s.say('Sorry, make that 16.');
    // The hand-off under test: turn 2 was parsed WITH the pending edit, class and register date.
    expect(seen[1].system).toContain('Marks Maths UT2: Ravi Kumar = 18');
    expect(seen[1].system).toContain(`Register date being filled in: ${TODAY}`);
    expect(seen[1].system).toContain('Class 6A');
    expect(seen[1].user).toContain('Sorry, make that 16.');
    expect(s.last?.kind === 'staged' && s.last.mode).toBe('correct');
    expect(s.staged!.id).toBe(firstId); // same pending entry
    expect(s.staged!.intent.marks!.entries).toEqual([{ name: 'Ravi Kumar', value: 16 }]); // no duplicate
    expect(s.plan!.mutations.map((m) => [m.rowLabel, m.column, m.newValue])).toEqual([['Roll 01 · Ravi Kumar', 'Maths_UT2', 16]]);
    expect(JSON.stringify(s.workbook)).toBe(before); // still nothing written

    await s.say('confirm');
    expect(marksRow(s.workbook, 'Ravi Kumar').Maths_UT2).toBe(16);
    // Only that one cell differs from the original workbook.
    const original = JSON.parse(before) as Workbook;
    marksRow(original, 'Ravi Kumar').Maths_UT2 = 16;
    expect(JSON.stringify(s.workbook)).toBe(JSON.stringify(original));

    await s.say('undo');
    expect(JSON.stringify(s.workbook)).toBe(before);
  });

  it('two deterministic parser fixtures can be staged, confirmed and undone', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const s = new Session(demo6A());
    const before = JSON.stringify(s.workbook);
    await s.say('Give Ravi Kumar 18 in Maths UT2');
    expect(s.staged!.intent.marks!.entries).toEqual([{ name: 'ravi kumar', value: 18 }]);
    const id = s.staged!.id;
    await s.say('Sorry, make that 16');
    expect(s.staged!.id).toBe(id);
    expect(s.staged!.intent.marks!.entries).toEqual([{ name: 'ravi kumar', value: 16 }]);
    expect(JSON.stringify(s.workbook)).toBe(before);
    s.confirm();
    expect(marksRow(s.workbook, 'Ravi Kumar').Maths_UT2).toBe(16);
    s.undoLast();
    expect(JSON.stringify(s.workbook)).toBe(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('follow-up turns', () => {
  it('asks which value when "that" could be several, and keeps the preview until answered', async () => {
    const s = new Session(smallClass());
    await s.say('Maths UT2 marks: Ravi Kumar 18, Sita Devi 20');
    const held = s.staged!.intent.marks!.entries;
    const out = await s.say('Sorry, make that 16');
    expect(out.kind).toBe('question');
    expect(out.kind === 'question' && out.options).toEqual(["ravi kumar's Maths UT2 mark (18)", "sita devi's Maths UT2 mark (20)"]);
    expect(s.staged!.intent.marks!.entries).toEqual(held); // preview preserved
    expect(s.staged!.question?.kind).toBe('value');
    expect(() => s.confirm()).toThrow(); // can't save past an open question
    await s.say('Sita');
    expect(s.staged!.question ?? null).toBeNull();
    expect(s.staged!.intent.marks!.entries).toEqual([{ name: 'ravi kumar', value: 18 }, { name: 'sita devi', value: 16 }]);
  });

  it('keeps the preview when the AI itself asks a clarifying question', async () => {
    mockGemini([
      { turn: 'new', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 18 }, { name: 'Sita Devi', value: 20 }] } },
      { turn: 'clarify', clarification: 'Change whose mark to 16: Ravi Kumar (18) or Sita Devi (20)?' },
    ]);
    const s = new Session(smallClass(), { geminiKey: 'k' });
    await s.say('Maths UT2: Ravi Kumar 18, Sita Devi 20');
    const before = s.staged!.intent;
    const out = await s.say('sorry make that 16');
    expect(out.kind === 'question' && out.prompt).toContain('Ravi Kumar (18) or Sita Devi (20)');
    expect(s.staged!.intent).toBe(before);
  });

  it('"Mark Ravi absent" asks which Ravi, and the reply "Ravi Teja" resolves it without repeating the command', async () => {
    const { seen, fetchMock } = mockGemini([
      { turn: 'new', absentees: ['Ravi'] },
      { turn: 'answer', answer: 'Ravi Teja' },
    ]);
    const s = new Session(demo6A(), { geminiKey: 'k' });
    await s.say('Mark Ravi absent');
    expect(s.plan!.ambiguities.map((a) => a.candidates.map((c) => c.label))).toEqual([['Ravi Kumar (Roll 01)', 'Ravi Teja (Roll 02)']]);
    const id = s.staged!.id;
    const out = await s.say('Ravi Teja');
    expect(out.kind === 'staged' && out.mode).toBe('answer');
    expect(s.staged!.id).toBe(id);
    expect(s.plan!.ambiguities).toEqual([]);
    expect(s.plan!.stats.absentNames).toEqual(['Ravi Teja']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(seen[1].system).toContain('OPEN question shown to the teacher: Which "Ravi"?');
  });

  it('"Also mark Sita absent" adds to the preview and keeps what was there', async () => {
    const { seen } = mockGemini([
      { turn: 'new', absentees: ['Ravi Kumar'], mdmCount: 38 },
      { turn: 'add', absentees: ['Sita'] }, // the model returns only the new item
    ]);
    const s = new Session(demo6A(), { geminiKey: 'k' });
    await s.say('Ravi Kumar absent, MDM 38');
    const id = s.staged!.id;
    await s.say('Also mark Sita absent');
    expect(seen[1].system).toContain('Attendance: absent = Ravi Kumar');
    expect(s.staged!.id).toBe(id);
    expect(s.plan!.stats.absentNames).toEqual(['Ravi Kumar', 'Sita Devi']);
    expect(s.staged!.intent.mdmCount).toBe(38);
  });

  it('the same addition works on the phone alone', async () => {
    const s = new Session(demo6A());
    await s.say('Ravi Kumar absent');
    await s.say('Also mark Sita absent');
    expect(s.plan!.stats.absentNames).toEqual(['Ravi Kumar', 'Sita Devi']);
  });

  it('"Ravi is present, not absent" as a correction moves him back to present', async () => {
    const s = new Session(smallClass());
    await s.say('Ravi Kumar and Sita Devi absent');
    await s.say('Sorry, Ravi Kumar is present, not absent');
    expect(s.plan!.stats.absentNames).toEqual(['Sita Devi']);
  });

  it('refuses to mix marks into an attendance preview, and keeps the preview', async () => {
    mockGemini([
      { turn: 'new', absentees: ['Sita Devi'] },
      { turn: 'add', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 18 }] } },
    ]);
    const s = new Session(smallClass(), { geminiKey: 'k' });
    await s.say('Sita Devi absent');
    const held = s.staged;
    const out = await s.say('also give Ravi Kumar 18 in Maths UT2');
    expect(out.kind === 'kept' && out.reason).toBe('conflict');
    expect(s.staged).toBe(held);
  });
});

describe('pending context is scoped and never leaks', () => {
  it('after Confirm, "make that 16" does not touch the saved edit', async () => {
    const s = new Session(demo6A());
    await s.say('Give Ravi Kumar 18 in Maths UT2');
    s.confirm();
    const out = await s.say('Sorry, make that 16');
    expect(out.kind).toBe('empty');
    expect(s.staged).toBeNull();
    expect(marksRow(s.workbook, 'Ravi Kumar').Maths_UT2).toBe(18);
  });

  it('after Cancel, the next command starts fresh and the parser is told nothing is pending', async () => {
    const { seen } = mockGemini([
      { turn: 'new', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 18 }] } },
      { turn: 'new', absentees: ['Sita Devi'] },
    ]);
    const s = new Session(demo6A(), { geminiKey: 'k' });
    await s.say('Give Ravi Kumar 18 in Maths UT2');
    await s.say('cancel');
    expect(s.staged).toBeNull();
    await s.say('Sita Devi absent');
    expect(seen[1].system).toContain('PENDING preview: none');
    expect(s.staged!.intent.marks).toBeNull();
  });

  it('a preview made for another register date or class is not used as context', async () => {
    const s = new Session(demo6A());
    await s.say('Give Ravi Kumar 18 in Maths UT2');
    s.date = YESTERDAY; // the app clears the preview on a date change; this proves the scope check alone is enough
    const out = await s.say('Sorry, make that 16');
    expect(out.kind).toBe('empty');
    expect(s.staged!.intent.marks!.entries[0].value).toBe(18);
    s.date = TODAY;
    s.workbook = { ...s.workbook, classLabel: '3B' };
    expect((await s.say('Sorry, make that 16')).kind).toBe('empty');
  });
});

describe('provider failures', () => {
  const invalid = new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"absentees":"oops"}' }] } }] }), { status: 200 });

  it('invalid AI output during a correction keeps the preview and explains what to do', async () => {
    mockGemini([{ turn: 'new', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 18 }] } }, invalid]);
    const s = new Session(demo6A(), { geminiKey: 'k' });
    await s.say('Give Ravi Kumar 18 in Maths UT2');
    const held = s.staged;
    // The on-device parser reads this as a complete, unrelated command - it must not replace the preview.
    const out = await s.say('Ravi Teja ko Maths UT2 mein 12 do');
    expect(out.kind).toBe('kept');
    if (out.kind === 'kept') {
      expect(out.reason).toBe('provider-failed');
      expect(out.message).toContain('response broke the schema');
      expect(out.trace.find((t) => t.id === 'provider-gemini')?.status).toBe('fail');
    }
    expect(s.staged).toBe(held);
  });

  it('a rejected key during a clear "make that 16" keeps the pending preview', async () => {
    mockGemini([
      { turn: 'new', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 18 }] } },
      new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 }),
    ]);
    const s = new Session(demo6A(), { geminiKey: 'k' });
    await s.say('Give Ravi Kumar 18 in Maths UT2');
    const held = s.staged;
    expect(await s.say('Sorry, make that 16')).toMatchObject({ kind: 'kept', message: expect.stringContaining('key rejected') });
    expect(s.staged).toBe(held);
  });

  it('Gemini fails, Groq answers: the trace shows both and the result is credited to Groq', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes('generativelanguage')
        ? new Response('{}', { status: 403 })
        : new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...EMPTY, absentees: ['Sita Devi'] }) } }] }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const s = new Session(smallClass(), { geminiKey: 'g', groqKey: 'q' });
    const out = await s.say('Sita Devi absent');
    expect(s.staged!.source).toBe('groq');
    const ids = out.trace.map((t) => `${t.id}:${t.status}`);
    expect(ids).toContain('provider-gemini:fail');
    expect(ids).toContain('provider-groq:ok');
    expect(out.trace.find((t) => t.id === 'parse')!.label).toContain('Groq');
  });

  it('with nothing pending, a provider failure leaves the register untouched', async () => {
    mockGemini([new Response('{}', { status: 403 })]);
    const s = new Session(smallClass(), { geminiKey: 'k' });
    expect(await s.say('Sita Devi absent')).toMatchObject({ kind: 'kept', reason: 'provider-failed' });
    expect(s.staged).toBeNull();
  });
});

describe('read-only question: who was absent yesterday?', () => {
  const history: AttendanceHistory = {
    [YESTERDAY]: { 'Ravi Kumar': 'Absent', 'Sita Devi': 'Present', 'Arjun Reddy': 'Absent' },
    '2026-11-28': { 'Ravi Kumar': 'Present', 'Sita Devi': 'Present', 'Arjun Reddy': 'Present' },
  };

  it('answers from saved attendance with the resolved date, and leaves the pending edit alone', async () => {
    const { fetchMock } = mockGemini([
      { turn: 'new', marks: { subject: 'Maths', test: 'UT2', entries: [{ name: 'Ravi Kumar', value: 18 }] } },
      { query: { type: 'absentees', day: 'yesterday' } },
    ]);
    const s = new Session(smallClass(), { geminiKey: 'k' });
    s.history = history;
    await s.say('Give Ravi Kumar 18 in Maths UT2');
    const held = s.staged;
    const wb = JSON.stringify(s.workbook);
    const out = await s.say('Who was absent yesterday?');
    expect(out.kind).toBe('answer');
    if (out.kind === 'answer') {
      expect(out.answer.date).toBe(YESTERDAY);
      expect(out.answer.title).toBe('Absent on 29-11-2026 (yesterday): 2');
      expect(out.answer.absent).toEqual(['Ravi Kumar', 'Arjun Reddy']);
      expect(out.source).toBe('gemini');
    }
    expect(s.staged).toBe(held); // pending edit intact
    expect(JSON.stringify(s.workbook)).toBe(wb);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('tells a day with nobody absent apart from a day with no record', async () => {
    const s = new Session(smallClass());
    s.history = history;
    const none = await s.say('Who was absent on 28-11-2026?');
    expect(none.kind === 'answer' && [none.answer.status, none.answer.title]).toEqual(['recorded', 'Nobody was absent on 28-11-2026']);
    const missing = await s.say('Who was absent on 27-11-2026?');
    expect(missing.kind === 'answer' && [missing.answer.status, missing.answer.title]).toEqual(['none', 'No attendance record for 27-11-2026']);
  });

  it('understands the Hinglish and Telugu-English forms, and asks for the day when none is said', async () => {
    const s = new Session(smallClass());
    s.history = history;
    for (const q of ['kal kaun absent tha?', 'ninna evaru raledu?']) {
      const out = await s.say(q);
      expect(out.kind === 'answer' && out.answer.date).toBe(YESTERDAY);
    }
    const vague = await s.say('who was absent?');
    expect(vague.kind === 'answer' && vague.answer.status).toBe('needs-day');
  });
});

describe('natural classroom language (on-device parser)', () => {
  const change = async (text: string): Promise<unknown> => {
    const s = new Session(smallClass());
    await s.say(text);
    return s.plan!.mutations.filter((m) => m.column === 'Status').map((m) => [m.rowLabel, m.newValue]);
  };

  it('three ways of saying Ravi is absent give the same change', async () => {
    const english = await change("Ravi didn't come today.");
    expect(english).toEqual([['Roll 01 · Ravi Kumar', 'Absent'], ['Roll 02 · Sita Devi', 'Present'], ['Roll 03 · Arjun Reddy', 'Present']]);
    expect(await change('Ravi aaj nahi aaya.')).toEqual(english);
    expect(await change('Ravi ivala raledu.')).toEqual(english);
  });

  it('negation: "Ravi is present, not absent" marks him present', async () => {
    const s = new Session(smallClass());
    await s.say('Ravi is present, not absent');
    expect(s.staged!.intent.presentNames).toEqual(['ravi']);
    expect(s.staged!.intent.absentees).toEqual([]);
    s.confirm();
    expect(statusOf(s.workbook, 'Ravi Kumar')).toBe('Present');
  });

  it('self-correction: "Give Ravi 18 in Maths UT2 — sorry, 16" previews 16 only', async () => {
    const s = new Session(smallClass());
    await s.say('Give Ravi 18 in Maths UT2 — sorry, 16.');
    expect(s.staged!.intent.marks).toEqual({ subject: 'Maths', test: 'UT2', entries: [{ name: 'ravi', value: 16 }] });
    expect(s.plan!.mutations.map((m) => [m.rowLabel, m.column, m.newValue])).toEqual([['Roll 01 · Ravi Kumar', 'Maths_UT2', 16]]);
  });

  it('never invents a student: an unknown name is reported, not matched to someone', async () => {
    const s = new Session(smallClass());
    await s.say('Zubeida absent');
    expect(s.plan!.mutations).toEqual([]);
    expect(s.plan!.warnings.some((w) => w.kind === 'unknown-name')).toBe(true);
  });
});

describe('AI contract', () => {
  const schema = { sheets: [] };

  it('labels the single transcript and includes the turn context in the instructions', () => {
    expect(userMessage('Ravi aaj nahi aaya')).toContain('original transcript');
    expect(userMessage('Ravi aaj nahi aaya')).toContain('no translation exists');
    const prompt = buildSystemPrompt(schema, '6A', { date: TODAY, today: TODAY, pending: ['Marks Maths UT2: Ravi Kumar = 18'], question: 'Which "Ravi"? Options: Ravi Kumar | Ravi Teja' });
    expect(prompt).toContain('Marks Maths UT2: Ravi Kumar = 18');
    expect(prompt).toContain('OPEN question shown to the teacher: Which "Ravi"?');
    expect(prompt).toContain('Ravi ivala raledu');
    expect(prompt).toContain('Never fill in a missing detail');
  });

  it('validates turn, clarification and query in the reply', () => {
    expect(coerceIntent({ ...EMPTY, turn: 'correct' }, 'en').turn).toBe('correct');
    expect(coerceIntent({ ...EMPTY }, 'en').turn).toBeUndefined();
    expect(coerceIntent({ ...EMPTY, query: { type: 'absentees', day: 'yesterday' } }, 'en').query).toEqual({ type: 'absentees', day: 'yesterday' });
    expect(() => coerceIntent({ ...EMPTY, turn: 'rewrite-everything' }, 'en')).toThrow();
    expect(() => coerceIntent({ ...EMPTY, turn: 'clarify' }, 'en')).toThrow(); // a clarify turn must carry its question
    expect(() => coerceIntent({ ...EMPTY, query: { type: 'absentees', day: 'last week' } }, 'en')).toThrow();
  });
});

describe('existing behaviour is unchanged', () => {
  it('a single-turn command stages the same plan as before', async () => {
    const s = new Session(demo6A());
    await s.say('Sita aur Arjun absent hain, MDM 38');
    expect(s.plan!.stats.absentNames).toEqual(['Sita Devi', 'Arjun Reddy']);
    expect(s.plan!.stats.mdm).toBe(38);
    expect(s.staged!.scope).toEqual({ classLabel: '6A', date: TODAY });
  });

  it('a multi-class sentence is still split per class and each part parsed on its own', async () => {
    const segments = splitByClass('6A mein Ravi Kumar absent, 3B mein Aarav absent', ['6A', '3B']);
    expect(segments.map((x) => x.label)).toEqual(['6A', '3B']);
    const wb3B = buildDemoWorkbook('3B', DEMO_CLASSES[1].names, NOW);
    const r = await fixturePipeline({ transcript: segments[1].text, workbook: wb3B, signal: null, confidence: null, groqKey: '', groqModel: 'm', online: true });
    expect(r.kind === 'staged' && r.intent.absentees).toEqual(['aarav']);
  });
});
