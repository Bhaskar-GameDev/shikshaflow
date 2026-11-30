import type { CellValue, Lang } from '../types';

/** A spoken mark: a number, or "AB" when the student missed the test. */
export type MarkValue = number | 'AB';

export interface MarkEntry {
  /** Name exactly as spoken - resolution against the roster happens in the planner. */
  name: string;
  value: MarkValue;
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
  | { type: 'resolveName'; key: string; choice: string };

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
}

export interface Plan {
  mutations: Mutation[];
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
