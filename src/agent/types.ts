import type { CellValue, Lang } from '../types';
import type { SpokenDay } from './normalize';

/** A spoken mark: a number, or "AB" when the student missed the test. */
export type MarkValue = number | 'AB';

export interface MarkEntry {
  /** Name exactly as spoken - resolution against the roster happens in the planner. */
  name: string;
  value: MarkValue;
  /** "15 out of 25": the maximum the teacher said, checked against the column's maximum. */
  outOf?: number | null;
}

export interface MarksIntent {
  subject: string | null;
  test: string | null;
  entries: MarkEntry[];
}

export interface DiaryIntent {
  period: number | null;
  topic: string;
  notes: string;
  presentCount: number | null;
}

export interface StudentAddIntent {
  name: string;
  roll?: string;
  phone?: string;
}

export interface StudentRemoveIntent {
  name?: string;
  roll?: string;
}

export interface StudentUpdateIntent {
  name?: string;
  roll?: string;
  phone?: string;
}

export interface StudentRemoval {
  name: string;
  roll: string;
  attendanceSheet?: string;
  attendanceRowIndex: number;
  marksSheet?: string;
  marksRowIndex?: number;
}

/**
 * A general change to the register that the AI brain can ask for ("add a Fees column",
 * "Ravi ka fees 500"). Tab, column and row names are as spoken; the planner matches them
 * to the workbook and refuses anything unsafe.
 */
export type RegisterEdit =
  | { op: 'addColumn'; sheet: string; column: string }
  | { op: 'removeColumn'; sheet: string; column: string }
  | { op: 'renameColumn'; sheet: string; column: string; newName: string }
  | { op: 'addSheet'; sheet: string; columns: string[] }
  | { op: 'setCell'; sheet: string; row: string; column: string; value: string | number | null };

/** A register edit after matching: real tab / column names, ready to apply. */
export type StructuralChange =
  | { op: 'addColumn'; sheet: string; column: string; label: string }
  | { op: 'removeColumn'; sheet: string; column: string; label: string }
  | { op: 'renameColumn'; sheet: string; column: string; newName: string; label: string }
  | { op: 'addSheet'; sheet: string; columns: string[]; label: string };

/**
 * How one spoken turn relates to the edit that is waiting for Confirm:
 * - new      a fresh command (replaces any pending preview)
 * - add      "also mark Sita absent" - adds to the pending preview, keeping what is there
 * - correct  "sorry, make that 16" - revises part of the pending preview
 * - clarify  the parser cannot tell what is meant and asks one question
 * - answer   the teacher is answering the question the preview is waiting on
 */
export type TurnKind = 'new' | 'add' | 'correct' | 'clarify' | 'answer';

/** A read-only question about the register. Nothing is staged or written for it. */
export interface RegisterQuery {
  type: 'absentees' | 'summary' | 'meals' | 'present-count' | 'unmarked' | 'student-status';
  student?: string;
  /** "today", "yesterday", "day-before-yesterday", or an explicit YYYY-MM-DD. */
  day: string;
}

/** A question the preview is waiting on that is not a student-name choice. */
export interface PendingQuestion {
  /** value: "make that 16" could mean several pending numbers. model: the AI asked. */
  kind: 'value' | 'model';
  prompt: string;
  /** value questions: the number the teacher gave, and what it could replace. */
  value?: number;
  options?: { id: string; label: string }[];
}

/**
 * The structured meaning of one spoken command. Both parsers (local and Groq)
 * produce exactly this shape; everything downstream is deterministic.
 */
export interface ParsedIntent {
  language: Lang;
  classLabel: string | null;
  absentees: string[];
  presentNames: string[];
  allPresent: boolean;
  presentCount: number | null;
  absentCount: number | null;
  mdmCount: number | null;
  marks: MarksIntent | null;
  diary: DiaryIntent | null;
  smsTargets: string[];
  smsAllAbsent: boolean;
  addStudents?: StudentAddIntent[];
  removeStudents?: StudentRemoveIntent[];
  updateStudents?: StudentUpdateIntent[];
  /** General register edits (AI brain only). */
  edits?: RegisterEdit[];
  /** Follow-up handling; absent or "new" for a fresh command. */
  turn?: TurnKind;
  /** turn = clarify: the one question to ask the teacher. */
  clarification?: string | null;
  /** turn = answer: the option the teacher chose, in their words. */
  answer?: string | null;
  /** A bare corrected number ("make that 16") whose target is worked out from the pending edit. */
  reviseValue?: number | null;
  /**
   * Follow-up only: names to take back out of the pending preview ("Sita nahi, Pooja" withdraws
   * Sita). Withdrawing is not the same as marking present: the child simply stops being part of
   * this command.
   */
  withdraw?: string[];
  /**
   * AI parsers only: parts of the answer that could not be found in what the teacher said
   * (verify.ts). The planner asks for a deliberate yes before any of it can be saved.
   */
  unverified?: string[];
  /** A read-only question instead of a change. */
  query?: RegisterQuery | null;
  /** A day other than the register date said in the command ("kal", "yesterday"); the planner asks. */
  day?: SpokenDay | null;
  unparsed: string[];
}

export function emptyIntent(language: Lang = 'en'): ParsedIntent {
  return {
    language,
    classLabel: null,
    absentees: [],
    presentNames: [],
    allPresent: false,
    presentCount: null,
    absentCount: null,
    mdmCount: null,
    marks: null,
    diary: null,
    smsTargets: [],
    smsAllAbsent: false,
    addStudents: [],
    removeStudents: [],
    updateStudents: [],
    edits: [],
    unparsed: [],
  };
}

export function isEmptyIntent(i: ParsedIntent): boolean {
  return (
    i.absentees.length === 0 &&
    i.presentNames.length === 0 &&
    !i.allPresent &&
    i.presentCount === null &&
    i.absentCount === null &&
    i.mdmCount === null &&
    (i.marks === null || i.marks.entries.length === 0) &&
    i.diary === null &&
    i.smsTargets.length === 0 &&
    !i.smsAllAbsent &&
    (!i.addStudents || i.addStudents.length === 0) &&
    (!i.removeStudents || i.removeStudents.length === 0) &&
    (!i.updateStudents || i.updateStudents.length === 0) &&
    (!i.edits || i.edits.length === 0)
  );
}

export type AgentCommand = 'confirm' | 'undo' | 'cancel';
export type ParserSource = 'local' | 'groq' | 'gemini';

/** One staged cell edit. Nothing here touches the workbook until the teacher confirms. */
export interface Mutation {
  id: string;
  sheet: string;
  rowIndex: number;
  isNewRow: boolean;
  rowLabel: string;
  column: string;
  oldValue: CellValue;
  newValue: CellValue;
  /** Auto-filled by the agent (timestamps, dates, computed totals) rather than spoken. */
  derived: boolean;
  note?: string;
  /** Amber guardrail flag - a flagged mutation blocks the commit until fixed. */
  flag?: 'range';
}

export interface AmbiguityCandidate {
  key: string;
  label: string;
  score: number;
}

export interface Ambiguity {
  /** Normalised spoken name, used as the resolution key. */
  key: string;
  spoken: string;
  contexts: string[];
  reason: 'multiple' | 'suggestion';
  candidates: AmbiguityCandidate[];
}

export type PlanFix =
  | { type: 'setPresentCount'; value: number }
  | { type: 'setMdmCount'; value: number }
  | { type: 'setDiaryPresent'; value: number }
  | { type: 'setMark'; entryIndex: number; value: MarkValue }
  | { type: 'dropMark'; entryIndex: number }
  | { type: 'resolveName'; key: string; choice: string }
  /** The teacher has read a warning that needs a deliberate yes ("Yes, remove Ravi Kumar") and agrees. */
  | { type: 'acknowledge'; id: string };

export interface PlanWarning {
  id: string;
  kind: 'range' | 'math' | 'mdm' | 'unknown-name' | 'schema' | 'class' | 'info';
  tone: 'amber' | 'red' | 'info';
  title: string;
  message: string;
  /** Blocking warnings must be resolved before Confirm is enabled. */
  blocking: boolean;
  fixes: { label: string; fix: PlanFix }[];
  /** When set, the card shows a number box so the teacher can type the corrected mark. */
  customMark?: { entryIndex: number; max: number };
}

export interface SmsDraft {
  key: string;
  studentName: string;
  roll: string;
  phone: string;
  lang: Lang;
  text: string;
  kind: 'absence' | 'marks' | 'general';
}

export interface SmsEdit {
  lang?: Lang;
  text?: string;
  removed?: boolean;
}

/** Everything the teacher can adjust on a staged command before confirming. */
export interface StagedState {
  id: string;
  transcript: string;
  intent: ParsedIntent;
  source: ParserSource;
  notice: string | null;
  /** spoken-name key -> chosen roster key, or SKIP. */
  resolutions: Record<string, string>;
  smsEdits: Record<string, SmsEdit>;
  /** Class and register date this pending edit belongs to; follow-ups only apply inside it. */
  scope?: { classLabel: string; date: string };
  /** An open question other than a name choice; the preview stays as it is until answered. */
  question?: PendingQuestion | null;
  /** Ids of warnings the teacher explicitly accepted ("Yes, save anyway"). */
  acknowledged?: string[];
}

export interface UnchangedCell {
  sheet: string;
  rowLabel: string;
  column: string;
  value: CellValue;
}

export interface Plan {
  mutations: Mutation[];
  /** Cells the command asked for that already match the register. */
  unchanged?: UnchangedCell[];
  /** Column / tab changes, applied before the cell mutations. */
  structural?: StructuralChange[];
  studentRemovals?: StudentRemoval[];
  ambiguities: Ambiguity[];
  warnings: PlanWarning[];
  smsDrafts: SmsDraft[];
  routedTabs: string[];
  /** Unresolved ambiguities + blocking warnings. Confirm is disabled while > 0. */
  blockers: number;
  headline: string;
  spokenSummary: string;
  /** Big-number summary for the result card. `attendance` is false when the command didn't touch attendance. */
  stats: PlanStats;
}

export interface PlanStats {
  attendance: boolean;
  roster: number;
  present: number;
  absent: number;
  /** Students marked absent after this plan (resolved names only). */
  absentNames: string[];
  mdm: number | null;
}

export interface TraceStep {
  id: string;
  label: string;
  detail: string;
  status: 'ok' | 'warn' | 'fail';
}

export const SKIP = '__skip__';
