import { describe, expect, it } from 'vitest';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import { DEMO_CHIPS } from '../data/demoChips';
import { previousSchoolDays, toISODate } from '../lib/dates';
import type { Row, Workbook } from '../types';

function createTestWorkbook(now: Date): Workbook {
  const base = createDefaultWorkbook('6A', 'Class_6A_Register.xlsx');
  const [d1, d2, d3] = previousSchoolDays(now, 3).map(toISODate);
  const lastUpdated = `${d1} 09:05`;
  const students = [
    { roll: '01', name: 'Ravi Kumar', phone: '9000000101', science: 16, english: 14 },
    { roll: '02', name: 'Ravi Teja', phone: '9000000102', science: 13, english: 17 },
    { roll: '03', name: 'Sita Devi', phone: '9000000103', science: 19, english: 18 },
    { roll: '04', name: 'Arjun Reddy', phone: '9000000104', science: 11, english: 12 },
    { roll: '05', name: 'Meena Kumari', phone: '9000000105', science: 17, english: 16 },
    { roll: '06', name: 'Kiran Rao', phone: '9000000106', science: 14, english: 15 },
    { roll: '07', name: 'Lakshmi Priya', phone: '9000000107', science: 20, english: 19 },
    { roll: '08', name: 'Suresh Babu', phone: '9000000108', science: 9, english: 11 },
    { roll: '09', name: 'Anitha Rani', phone: '9000000109', science: 15, english: 17 },
    { roll: '10', name: 'Venkat Sai', phone: '9000000110', science: 12, english: 10 },
    { roll: '11', name: 'Divya Sri', phone: '9000000111', science: 18, english: 20 },
    { roll: '12', name: 'Karthik Naik', phone: '9000000112', science: 14, english: 13 },
  ];
  base.sheets[0].rows = students.map((s): Row => ({
    Roll_No: s.roll,
    Student_Name: s.name,
    Parent_Phone: s.phone,
    Status: 'Present',
    Last_Updated: lastUpdated,
  }));
  base.sheets[1].rows = [
    { Date: d3, Class: '6A', Total_Present: 11, MDM_Count: 11, Status: 'Submitted' },
    { Date: d2, Class: '6A', Total_Present: 12, MDM_Count: 11, Status: 'Submitted' },
    { Date: d1, Class: '6A', Total_Present: 12, MDM_Count: 12, Status: 'Submitted' },
  ];
  base.sheets[2].rows = students.map((s): Row => ({
    Roll_No: s.roll,
    Student_Name: s.name,
    Maths_UT2: null,
    Science_UT2: s.science,
    English_UT2: s.english,
    Max_Marks: 20,
  }));
  base.sheets[3].rows = [
    { Date: d2, Period: 2, Class: '6A', Topic_Covered: 'Whole numbers - revision', Present_Count: 12, Teacher_Notes: 'Homework: Exercise 2.3' },
    { Date: d1, Period: 3, Class: '6A', Topic_Covered: 'Fractions - introduction', Present_Count: 12, Teacher_Notes: 'Used paper-folding activity' },
    { Date: d1, Period: 5, Class: '6A', Topic_Covered: 'Science: Separation of substances', Present_Count: 12, Teacher_Notes: 'Lab demo pending' },
  ];
  return base;
}
import { applyPlan, applyUndo } from './commit';
import { levenshtein, matchName, similarity } from './fuzzy';
import { coerceIntent } from './groqParser';
import { detectCommand, parseLocal } from './localParser';
import { assessSignal } from './noise';
import { buildParserContext } from './pipeline';
import { applyFix, buildPlan, buildRoster } from './planner';
import { inspectWorkbook } from './schema';
import { SKIP, type Plan, type StagedState } from './types';

const NOW = new Date(2026, 10, 28, 9, 30);
const TODAY = toISODate(NOW);
const OPTS = { now: NOW, smsLang: 'auto' as const };

function stageFor(transcript: string, wb: Workbook): StagedState {
  const ctx = buildParserContext(wb, inspectWorkbook(wb));
  return {
    id: 't',
    transcript,
    intent: parseLocal(transcript, ctx),
    source: 'local',
    notice: null,
    resolutions: {},
    smsEdits: {},
  };
}
const chip = (id: string): string => DEMO_CHIPS.find((c) => c.id === id)!.transcript;
const diff = (plan: Plan): string[] =>
  plan.mutations.map((m) => `[${m.sheet}] ${m.rowLabel} -> ${m.column}: ${m.oldValue ?? '∅'} -> ${m.newValue}`);
const cell = (wb: Workbook, sheet: string, row: number, col: string) =>
  wb.sheets.find((s) => s.name === sheet)!.rows[row][col];

describe('fuzzy matching', () => {
  const wb = createTestWorkbook(NOW);
  const schema = inspectWorkbook(wb);
  const roster = buildRoster(wb.sheets[0], schema.attendance!);

  it('computes Levenshtein distance', () => {
    expect(levenshtein('seeta', 'sita')).toBe(2);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });
  it('treats phonetic spellings as the same name', () => {
    expect(similarity('Seeta', 'Sita')).toBe(1);
    expect(similarity('Laxmi', 'Lakshmi')).toBe(1);
    expect(similarity('Kartik', 'Karthik')).toBe(1);
  });
  it('resolves Seeta -> Sita Devi', () => {
    const m = matchName('Seeta', roster);
    expect(m.kind === 'resolved' && m.entry.name).toBe('Sita Devi');
  });
  it('flags a bare "Ravi" as ambiguous between exactly two students', () => {
    const m = matchName('Ravi', roster);
    expect(m.kind).toBe('ambiguous');
    expect(m.kind === 'ambiguous' && m.candidates.map((c) => c.entry.name)).toEqual(['Ravi Kumar', 'Ravi Teja']);
  });
  it('resolves full names exactly', () => {
    const m = matchName('ravi teja', roster);
    expect(m.kind === 'resolved' && m.entry.roll).toBe('02');
  });
  it('reports unknown names instead of guessing', () => {
    expect(matchName('Zubeida', roster).kind).toBe('unknown');
  });
});

describe('schema inspection', () => {
  it('routes the four demo tabs by their columns', () => {
    const s = inspectWorkbook(createTestWorkbook(NOW));
    expect(s.attendance?.name).toBe('Attendance');
    expect(s.mdm?.name).toBe('MDM_Log');
    expect(s.marks?.name).toBe('Marks_PMR');
    expect(s.diary?.name).toBe('Daily_Diary');
    expect(s.marks?.subjectColumns).toEqual(['Maths_UT2', 'Science_UT2', 'English_UT2']);
  });
  it('recognises a custom register with different headers', () => {
    const wb: Workbook = {
      fileName: 'x.xlsx',
      classLabel: '7B',
      isDemo: false,
      sheets: [
        { name: 'Hajri', columns: ['Roll', 'Name', 'Mobile', 'Attendance'], rows: [{ Roll: 1, Name: 'Asha Rao', Mobile: '9', Attendance: 'P' }] },
      ],
    };
    const s = inspectWorkbook(wb);
    expect(s.attendance?.name).toBe('Hajri');
    const staged = stageFor('Asha absent', wb);
    const plan = buildPlan(staged, wb, OPTS);
    expect(diff(plan)).toEqual(['[Hajri] Roll 1 · Asha Rao -> Attendance: P -> A']);
  });
});

describe('demo 1 - Hinglish admin', () => {
  const wb = createTestWorkbook(NOW);
  const staged = stageFor(chip('hinglish-admin'), wb);
  const plan = buildPlan(staged, wb, OPTS);

  it('parses absentees, counts and the SMS request', () => {
    expect(staged.intent.absentees).toEqual(['ravi kumar', 'sita']);
    expect(staged.intent.presentCount).toBe(10);
    expect(staged.intent.mdmCount).toBe(9);
    expect(staged.intent.smsTargets).toEqual(['ravi kumar']);
    expect(staged.intent.language).toBe('hi');
    expect(staged.intent.classLabel).toBe('6A');
  });
  it('parses identically without punctuation (raw dictation)', () => {
    const bare = stageFor('class 6a ravi kumar aur sita absent hain 10 present mdm 9 ravi kumar ke parents ko sms bhejo', wb);
    expect({ ...bare.intent }).toEqual({ ...staged.intent });
  });
  it('stages attendance + a new MDM row with no warnings', () => {
    expect(plan.blockers).toBe(0);
    expect(plan.warnings.filter((w) => w.tone !== 'info')).toEqual([]);
    expect(diff(plan)).toEqual([
      '[Attendance] Roll 01 · Ravi Kumar -> Status: Present -> Absent',
      `[Attendance] Roll 01 · Ravi Kumar -> Last_Updated: ${cell(wb, 'Attendance', 0, 'Last_Updated')} -> ${TODAY} 09:30`,
      '[Attendance] Roll 03 · Sita Devi -> Status: Present -> Absent',
      `[Attendance] Roll 03 · Sita Devi -> Last_Updated: ${cell(wb, 'Attendance', 2, 'Last_Updated')} -> ${TODAY} 09:30`,
      `[MDM_Log] ${TODAY} · 6A -> Date: ∅ -> ${TODAY}`,
      `[MDM_Log] ${TODAY} · 6A -> Class: ∅ -> 6A`,
      `[MDM_Log] ${TODAY} · 6A -> Total_Present: ∅ -> 10`,
      `[MDM_Log] ${TODAY} · 6A -> MDM_Count: ∅ -> 9`,
      `[MDM_Log] ${TODAY} · 6A -> Status: ∅ -> Logged`,
    ]);
  });
  it('drafts one Hindi SMS to Ravi Kumar only', () => {
    expect(plan.smsDrafts).toHaveLength(1);
    expect(plan.smsDrafts[0]).toMatchObject({ studentName: 'Ravi Kumar', phone: '9000000101', lang: 'hi', kind: 'absence' });
    expect(plan.smsDrafts[0].text).toContain('अनुपस्थित');
  });
  it('never mutates the workbook until commit, and undo restores it exactly', () => {
    const snapshot = JSON.stringify(wb);
    const { workbook: after, undo } = applyPlan(wb, plan, 'c1', NOW);
    expect(JSON.stringify(wb)).toBe(snapshot);
    expect(cell(after, 'Attendance', 0, 'Status')).toBe('Absent');
    expect(after.sheets[1].rows).toHaveLength(4);
    const { workbook: reverted } = applyUndo(after, undo);
    expect(JSON.stringify(reverted)).toBe(snapshot);
  });
});

describe('demo 2 - marks with fuzzy name and range guardrail', () => {
  const wb = createTestWorkbook(NOW);
  const staged = stageFor(chip('tenglish-marks'), wb);
  const plan = buildPlan(staged, wb, OPTS);

  it('parses subject, test and four entries', () => {
    expect(staged.intent.marks).toEqual({
      subject: 'Maths',
      test: 'UT2',
      entries: [
        { name: 'ravi kumar', value: 18 },
        { name: 'seeta', value: 20 },
        { name: 'arjun', value: 'AB' },
        { name: 'meena', value: 25 },
      ],
    });
    expect(staged.intent.absentees).toEqual([]);
  });
  it('routes to Maths_UT2, matches Seeta, and blocks 25/20', () => {
    expect(diff(plan)).toEqual([
      '[Marks_PMR] Roll 01 · Ravi Kumar -> Maths_UT2: ∅ -> 18',
      '[Marks_PMR] Roll 03 · Sita Devi -> Maths_UT2: ∅ -> 20',
      '[Marks_PMR] Roll 04 · Arjun Reddy -> Maths_UT2: ∅ -> AB',
      '[Marks_PMR] Roll 05 · Meena Kumari -> Maths_UT2: ∅ -> 25',
    ]);
    expect(plan.mutations[1].note).toContain('Seeta');
    expect(plan.mutations[3].flag).toBe('range');
    expect(plan.blockers).toBe(1);
    expect(plan.warnings.find((w) => w.kind === 'range')?.fixes.map((f) => f.label)).toEqual(['Use 20 (max)', 'Skip this mark']);
  });
  it('unblocks after the one-tap fix', () => {
    const fix = plan.warnings.find((w) => w.kind === 'range')!.fixes[0].fix;
    const fixed = buildPlan(applyFix(staged, fix), wb, OPTS);
    expect(fixed.blockers).toBe(0);
    expect(fixed.mutations[3].newValue).toBe(20);
    expect(fixed.mutations[3].flag).toBeUndefined();
  });
  it('refuses to write Unit Test 3 marks into a UT2 column', () => {
    const p = buildPlan(stageFor('Unit Test 3 Maths marks: Ravi Kumar 18', wb), wb, OPTS);
    expect(p.mutations).toEqual([]);
    expect(p.warnings[0].kind).toBe('schema');
  });
});

describe('demo 3 - ambiguous name', () => {
  const wb = createTestWorkbook(NOW);
  const staged = stageFor(chip('ambiguous-name'), wb);
  const plan = buildPlan(staged, wb, OPTS);

  it('blocks on the two Ravis and offers both as chips', () => {
    expect(staged.intent.language).toBe('te');
    expect(plan.blockers).toBe(1);
    expect(plan.ambiguities[0].candidates.map((c) => c.label)).toEqual(['Ravi Kumar (Roll 01)', 'Ravi Teja (Roll 02)']);
    expect(plan.mutations.every((m) => m.sheet === 'MDM_Log')).toBe(true);
    expect(plan.mutations.find((m) => m.column === 'Total_Present')?.newValue).toBe(11);
  });
  it('stages the chosen student once resolved', () => {
    const key = plan.ambiguities[0].candidates[1].key;
    const resolved = buildPlan(applyFix(staged, { type: 'resolveName', key: 'ravi', choice: key }), wb, OPTS);
    expect(resolved.blockers).toBe(0);
    expect(diff(resolved)[0]).toBe('[Attendance] Roll 02 · Ravi Teja -> Status: Present -> Absent');
    expect(resolved.warnings.filter((w) => w.tone === 'amber')).toEqual([]);
  });
  it('can skip the ambiguous name', () => {
    const skipped = buildPlan(applyFix(staged, { type: 'resolveName', key: 'ravi', choice: SKIP }), wb, OPTS);
    expect(skipped.blockers).toBe(0);
    expect(skipped.mutations.some((m) => m.sheet === 'Attendance')).toBe(false);
    expect(skipped.mutations.find((m) => m.column === 'Total_Present')?.newValue).toBe(12);
  });
});

describe('demo 4 - daily diary', () => {
  const wb = createTestWorkbook(NOW);
  const staged = stageFor(chip('daily-diary'), wb);
  const plan = buildPlan(staged, wb, OPTS);

  it('extracts period, topic, count and notes', () => {
    expect(staged.intent.diary).toEqual({
      period: 3,
      topic: 'Fractions chapter - completed',
      notes: '3 students need extra practice',
      presentCount: 10,
    });
  });
  it('appends one diary row and cross-checks the head-count against Attendance', () => {
    expect(diff(plan)).toEqual([
      `[Daily_Diary] ${TODAY} · Period 3 -> Date: ∅ -> ${TODAY}`,
      `[Daily_Diary] ${TODAY} · Period 3 -> Period: ∅ -> 3`,
      `[Daily_Diary] ${TODAY} · Period 3 -> Class: ∅ -> 6A`,
      `[Daily_Diary] ${TODAY} · Period 3 -> Topic_Covered: ∅ -> Fractions chapter - completed`,
      `[Daily_Diary] ${TODAY} · Period 3 -> Present_Count: ∅ -> 10`,
      `[Daily_Diary] ${TODAY} · Period 3 -> Teacher_Notes: ∅ -> 3 students need extra practice`,
    ]);
    const w = plan.warnings.find((x) => x.id === 'math-diary')!;
    expect(w.fixes[0].label).toBe('Auto-fix: use 12 present');
    expect(plan.blockers).toBe(0);
  });
  it('raises no warning once attendance has been taken', () => {
    const admin = buildPlan(stageFor(chip('hinglish-admin'), wb), wb, OPTS);
    const after = applyPlan(wb, admin, 'c1', NOW).workbook;
    const p = buildPlan(stageFor(chip('daily-diary'), after), after, OPTS);
    expect(p.warnings).toEqual([]);
  });
});

describe('guardrails', () => {
  const wb = createTestWorkbook(NOW);

  it('math mismatch: spoken present + absentees != roster, with one-tap auto-fix', () => {
    const staged = stageFor('Ravi Kumar absent, 10 present, MDM 9', wb);
    const plan = buildPlan(staged, wb, OPTS);
    const w = plan.warnings.find((x) => x.id === 'math')!;
    expect(w.tone).toBe('amber');
    expect(w.fixes[0].label).toBe('Auto-fix: use 11 present');
    const fixed = buildPlan(applyFix(staged, w.fixes[0].fix), wb, OPTS);
    expect(fixed.warnings.filter((x) => x.kind === 'math')).toEqual([]);
    expect(fixed.mutations.find((m) => m.column === 'Total_Present')?.newValue).toBe(11);
  });
  it('MDM count above present count is flagged', () => {
    const plan = buildPlan(stageFor('Divya absent, MDM 12', wb), wb, OPTS);
    const w = plan.warnings.find((x) => x.id === 'mdm');
    expect(w?.fixes[0].label).toBe('Auto-fix: set MDM to 11');
    expect(w?.blocking).toBe(false);
  });
  it('MDM count above the whole roll needs a deliberate yes', () => {
    const plan = buildPlan(stageFor('sab present, MDM 14', wb), wb, OPTS);
    const w = plan.warnings.find((x) => x.id === 'mdm-roster');
    expect(w?.blocking).toBe(true);
    expect(w?.fixes.map((f) => f.label)).toEqual(['Use 12 (present today)', 'Yes, 14 is right']);
    const accepted = buildPlan({ ...stageFor('sab present, MDM 14', wb), acknowledged: ['mdm-roster'] }, wb, OPTS);
    expect(accepted.blockers).toBe(0);
  });
  it('unknown names are reported, never silently dropped', () => {
    const plan = buildPlan(stageFor('Zubeida absent', wb), wb, OPTS);
    expect(plan.mutations).toEqual([]);
    expect(plan.warnings[0].kind).toBe('unknown-name');
  });
  it('understands Telugu and Hindi absence phrases and number words', () => {
    expect(stageFor('Kiran Rao raledu', wb).intent.absentees).toEqual(['kiran rao']);
    expect(stageFor('Divya nahi aayi, baarah mein se gyarah present', wb).intent).toMatchObject({ absentees: ['divya'], presentCount: 11 });
    expect(stageFor('MDM twenty one', wb).intent.mdmCount).toBe(21);
  });
  it('splits names spoken without a conjunction', () => {
    expect(stageFor('ravi kumar sita meena absent', wb).intent.absentees).toEqual(['ravi kumar', 'sita', 'meena']);
  });
  it('asks which Ravi when a first name is said twice ("Ravi Ravi Teja"), instead of merging it', () => {
    const staged = stageFor('Ravi Ravi Teja Sita absent', wb);
    expect(staged.intent.absentees).toEqual(['ravi', 'ravi teja', 'sita']);
    const plan = buildPlan(staged, wb, OPTS);
    expect(plan.blockers).toBe(1);
    expect(plan.ambiguities[0].candidates.map((c) => c.label)).toEqual(['Ravi Kumar (Roll 01)', 'Ravi Teja (Roll 02)']);
    expect(stageFor('Ravi Teja Sita absent', wb).intent.absentees).toEqual(['ravi teja', 'sita']);
  });
  it('messages every absentee on "absent students ke parents ko sms bhejo"', () => {
    const plan = buildPlan(stageFor('Kiran aur Divya absent, absent students ke parents ko SMS bhejo', wb), wb, OPTS);
    expect(plan.smsDrafts.map((d) => d.studentName)).toEqual(['Kiran Rao', 'Divya Sri']);
  });
  it('rejects noisy and garbled audio', () => {
    const noisy = { floorDb: -30, speechDb: -25, snrDb: 5 };
    const clear = { floorDb: -55, speechDb: -20, snrDb: 35 };
    expect(assessSignal('Ravi Kumar absent', noisy, null).reason).toBe('ambient');
    expect(assessSignal(chip('noisy-classroom'), clear, null).reason).toBe('garbled');
    expect(assessSignal('Ravi Kumar absent', clear, 0.3).reason).toBe('low-confidence');
    expect(assessSignal('Ravi Kumar absent', clear, 0.9).ok).toBe(true);
    // Typed text has no audio level and is never rejected as noise (SF-24).
    expect(assessSignal('Ravi Kumar absent', null, null).ok).toBe(true);
    // Pauses written as "..." are not garble.
    expect(assessSignal('Ravi absent... Sita absent...', clear, null).ok).toBe(true);
  });
  it('recognises spoken control words', () => {
    expect(detectCommand('Confirm')).toBe('confirm');
    expect(detectCommand('haan theek hai')).toBe('confirm');
    expect(detectCommand('confirm karo')).toBe('confirm');
    expect(detectCommand('Undo')).toBe('undo');
    expect(detectCommand('cancel karo')).toBe('cancel');
    expect(detectCommand('Ravi Kumar absent')).toBeNull();
  });
});

describe('Groq response validation', () => {
  const good = {
    language: 'hi', classLabel: '6A', absentees: ['Ravi Kumar'], presentNames: [], allPresent: false,
    presentCount: 11, absentCount: null, mdmCount: 10, marks: null, diary: null, smsTargets: [], smsAllAbsent: false,
  };
  it('accepts a conforming object', () => {
    expect(coerceIntent(good, 'en')).toMatchObject({ absentees: ['Ravi Kumar'], presentCount: 11, mdmCount: 10 });
  });
  it('rejects wrong types instead of trusting the model', () => {
    expect(() => coerceIntent({ ...good, presentCount: 'eleven' }, 'en')).toThrow();
    expect(() => coerceIntent({ ...good, absentees: 'Ravi' }, 'en')).toThrow();
    expect(() => coerceIntent('not json', 'en')).toThrow();
  });
});

describe('Voice Student Management', () => {
  const wb = createTestWorkbook(NOW);

  it('parses add student voice commands in English and Hindi', () => {
    const ctx = buildParserContext(wb, inspectWorkbook(wb));
    const i1 = parseLocal('Add student Rahul roll 15 phone 9876543210', ctx);
    expect(i1.addStudents).toBeDefined();
    expect(i1.addStudents![0]).toEqual({
      name: 'Rahul',
      roll: '15',
      phone: '9876543210',
    });

    const i2 = parseLocal('Naya student add karo Suresh roll 16', ctx);
    expect(i2.addStudents).toBeDefined();
    expect(i2.addStudents![0].name).toBe('Suresh');
    expect(i2.addStudents![0].roll).toBe('16');
  });

  it('parses remove student voice commands by name and roll', () => {
    const ctx = buildParserContext(wb, inspectWorkbook(wb));
    const i1 = parseLocal('Remove student Arjun Reddy', ctx);
    expect(i1.removeStudents).toBeDefined();
    expect(i1.removeStudents![0].name).toBe('Arjun Reddy');

    const i2 = parseLocal('Roll 5 ko remove karo', ctx);
    expect(i2.removeStudents).toBeDefined();
    expect(i2.removeStudents![0].roll).toBe('5');

    const i3 = parseLocal('Student Sita Devi ko remove karo', ctx);
    expect(i3.removeStudents).toBeDefined();
    expect(i3.removeStudents![0].name).toBe('Sita Devi');
  });

  it('keeps number-word surnames when adding a student', () => {
    const ctx = buildParserContext(wb, inspectWorkbook(wb));
    const i = parseLocal('Add student Ravi Das roll fifteen', ctx);
    expect(i.addStudents![0]).toMatchObject({ name: 'Ravi Das', roll: '15' });
  });

  it('does not crash on roster names with regex characters', () => {
    const odd = structuredClone(wb);
    odd.sheets[0].rows[0].Student_Name = 'Ravi (Jr';
    const ctx = buildParserContext(odd, inspectWorkbook(odd));
    expect(() => parseLocal('Remove Ravi (Jr', ctx)).not.toThrow();
  });

  it('stages removing a student as a real change and can commit and undo', () => {
    const staged = stageFor('Remove student Arjun Reddy', wb);
    const plan = buildPlan(staged, wb, OPTS);
    expect(plan.studentRemovals).toHaveLength(1);
    const { workbook: after, undo } = applyPlan(wb, plan, 'c1', NOW);
    expect(after.sheets[0].rows.some((r) => r.Student_Name === 'Arjun Reddy')).toBe(false);
    const restored = applyUndo(after, undo).workbook;
    expect(restored.sheets[0].rows).toEqual(wb.sheets[0].rows);
  });

  it('stages adding a student and can commit and undo', () => {
    const staged = stageFor('Add student Rahul roll 15 phone 9876543210', wb);
    const plan = buildPlan(staged, wb, OPTS);
    expect(plan.headline).toContain('Add 1 student');
    expect(plan.spokenSummary).toContain('Ready to add new student');

    const initialAttRows = wb.sheets[0].rows.length;
    const initialMarksRows = wb.sheets[2].rows.length;

    // Apply plan
    const commit = applyPlan(wb, plan, 'commit-add-1', NOW);
    expect(commit.workbook.sheets[0].rows.length).toBe(initialAttRows + 1);
    expect(commit.workbook.sheets[2].rows.length).toBe(initialMarksRows + 1);
    const newAttRow = commit.workbook.sheets[0].rows[initialAttRows];
    expect(newAttRow.Student_Name).toBe('Rahul');
    expect(newAttRow.Roll_No).toBe('15');
    expect(newAttRow.Parent_Phone).toBe('9876543210');

    // Undo commit
    const undone = applyUndo(commit.workbook, commit.undo);
    expect(undone.workbook.sheets[0].rows.length).toBe(initialAttRows);
    expect(undone.workbook.sheets[2].rows.length).toBe(initialMarksRows);
  });

  it('stages removing a student and can commit and undo', () => {
    const staged = stageFor('Remove student Arjun Reddy', wb);
    const plan = buildPlan(staged, wb, OPTS);
    expect(plan.studentRemovals).toBeDefined();
    expect(plan.studentRemovals![0].name).toBe('Arjun Reddy');
    expect(plan.headline).toContain('Remove 1 student (Arjun Reddy)');
    expect(plan.spokenSummary).toContain('Ready to remove Arjun Reddy');
    // A bare "ok" cannot remove a child: the removal waits for its own yes.
    expect(plan.blockers).toBe(1);
    expect(buildPlan({ ...staged, acknowledged: plan.warnings.filter((w) => w.id.startsWith('remove|')).map((w) => w.id) }, wb, OPTS).blockers).toBe(0);

    const initialAttRows = wb.sheets[0].rows.length;
    const initialMarksRows = wb.sheets[2].rows.length;

    // Apply plan
    const commit = applyPlan(wb, plan, 'commit-rem-1', NOW);
    expect(commit.workbook.sheets[0].rows.length).toBe(initialAttRows - 1);
    expect(commit.workbook.sheets[2].rows.length).toBe(initialMarksRows - 1);
    expect(commit.workbook.sheets[0].rows.some((r) => r.Student_Name === 'Arjun Reddy')).toBe(false);

    // Undo commit
    const undone = applyUndo(commit.workbook, commit.undo);
    expect(undone.workbook.sheets[0].rows.length).toBe(initialAttRows);
    expect(undone.workbook.sheets[2].rows.length).toBe(initialMarksRows);
    expect(undone.workbook.sheets[0].rows[3].Student_Name).toBe('Arjun Reddy');
  });

  it('parses update student phone voice commands including spaced numbers', () => {
    const ctx = buildParserContext(wb, inspectWorkbook(wb));
    const i1 = parseLocal('Prithvi parents phone number 98481 62013', ctx);
    expect(i1.updateStudents).toBeDefined();
    expect(i1.updateStudents![0].name).toBe('Prithvi');
    expect(i1.updateStudents![0].phone).toBe('9848162013');

    const i2 = parseLocal('Roll 3 phone number 9848162013', ctx);
    expect(i2.updateStudents).toBeDefined();
    expect(i2.updateStudents![0].roll).toBe('3');
    expect(i2.updateStudents![0].phone).toBe('9848162013');
  });

  it('stages updating parent phone number and applies commit and undo', () => {
    // In wb, Sita Devi is Roll 03
    const staged = stageFor('Sita Devi parents phone number 98481 62013', wb);
    const plan = buildPlan(staged, wb, OPTS);
    expect(plan.mutations.length).toBeGreaterThan(0);
    const phoneMutation = plan.mutations.find((m) => m.column === 'Parent_Phone');
    expect(phoneMutation).toBeDefined();
    expect(phoneMutation!.newValue).toBe('9848162013');

    const commit = applyPlan(wb, plan, 'commit-phone-1', NOW);
    expect(commit.workbook.sheets[0].rows[2].Parent_Phone).toBe('9848162013');

    const undone = applyUndo(commit.workbook, commit.undo);
    expect(undone.workbook.sheets[0].rows[2].Parent_Phone).toBe('9000000103');
  });
});
