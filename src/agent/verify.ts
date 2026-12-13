import { normName, similarity } from './fuzzy';
import { canonicalize } from './normalize';
import { romanize } from './translit';
import type { ParsedIntent } from './types';

/**
 * Checks what an AI parser returned against the words the teacher actually said (SF-21).
 *
 * The AI's answer is already type-checked, but a well-formed answer can still hold things nobody
 * said: a mocked reply turned "Ravi absent" into the removal of three other students, and text
 * inside a transcript can try to steer the model. So every student, number, removal and register
 * edit in the answer must be traceable to the transcript (or, for a follow-up, to the preview that
 * is already on screen). Anything that is not is listed here, and the planner then refuses a
 * one-word "confirm" until the teacher reads it and says yes.
 *
 * This is deliberately one-sided: it never changes the AI's answer, it only asks for a look.
 */

const REMOVE_CUE = /\b(?:remove|removed|delete|deleted|hatao|hata|hatado|nikaalo|nikalo|nikal|theeseyyi|tiseyyi|theeyandi|teeseyandi|drop|kaat|kaato|kato|strike|left the school|tc)\b/;
const ADD_CUE = /\b(?:add|added|new|naya|nayi|naye|jodo|jod|kotha|kottha|create|banao|bana|insert|admission|admit|joined|join|cherchu|cherchandi)\b/;
const RENAME_CUE = /\b(?:rename|renamed|badlo|badal|change|changed|call it|naam|peru|marchu|marchandi)\b/;

/** Number words -> digits, native script -> Roman, lowercase. */
function plain(text: string, nameTokens: ReadonlySet<string>): string {
  return canonicalize(romanize(text), nameTokens);
}

/** Ground roll references in the AI attendance result before resolving them against the roster. */
export function groundAttendanceRolls(intent: ParsedIntent, transcript: string): ParsedIntent {
  const reference = (value: string): string => {
    const match = /^roll\s*(?:number|no\.?)?\s*#?\s*(\d+)$/.exec(canonicalize(value).trim());
    return match ? `roll#${Number(match[1])}` : value;
  };
  const absentees = intent.absentees.map(reference);
  const presentNames = intent.presentNames.map(reference);
  // An all-present interpretation can lose the exception, particularly on a register
  // already marked present. Only ground a complete, unambiguous roll-only statement.
  const text = canonicalize(transcript).trim();
  const except = /^(?:all|everyone|everybody)(?:\s+(?:students|are|is))*\s+present\s*,?\s*except\s+roll\s*(?:numbers?|nos?\.?)?\s*#?\s*(\d+(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)(?:roll\s*(?:number|no\.?)?\s*#?\s*)?\d+)*)[.!]*$/.exec(text);
  if (except && !intent.query && intent.turn !== 'answer' && intent.turn !== 'clarify') {
    const rolls = except[1].match(/\d+/g)!.map((n) => `roll#${Number(n)}`);
    return { ...intent, allPresent: true, absentees: [...new Set(rolls)], presentNames: [], absentCount: null, presentCount: null };
  }
  return { ...intent, absentees, presentNames };
}

export interface TranscriptCheck {
  /** Plain-English lines, one per part of the AI's answer that was not found in what was said. */
  unverified: string[];
}

/**
 * @param transcript  what the teacher said this turn
 * @param context     extra text a follow-up may rightly refer to: the lines describing the pending preview
 */
export function checkAgainstTranscript(intent: ParsedIntent, transcript: string, context: string[] = [], nameTokens: ReadonlySet<string> = new Set()): TranscriptCheck {
  const said = plain(transcript, nameTokens);
  const saidWords = normName(said).split(' ').filter(Boolean);
  const contextWords = normName(plain(context.join(' . '), nameTokens)).split(' ').filter(Boolean);
  const numbers = new Set((said.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  const digitRun = said.replace(/\D/g, '');

  const heardIn = (words: string[], token: string): boolean => words.some((w) => w === token || (token.length >= 3 && w.length >= 3 && similarity(w, token) >= 0.75));
  /** A student counts as said when any one word of the name was heard: "Ravi" for "Ravi Kumar". */
  const nameSaid = (name: string): boolean => {
    const roll = /^roll\s*#?\s*(\d+)$/i.exec(name.trim());
    if (roll) return numbers.has(Number(roll[1]));
    const tokens = normName(romanize(name)).split(' ').filter((t) => t.length >= 2);
    if (tokens.length === 0) return true;
    return tokens.some((t) => heardIn(saidWords, t) || heardIn(contextWords, t));
  };
  const numberSaid = (n: number | null | undefined): boolean => n === null || n === undefined || numbers.has(n);
  const phoneSaid = (phone: string | undefined): boolean => {
    const digits = (phone ?? '').replace(/\D/g, '').slice(-10);
    return digits === '' || digitRun.includes(digits);
  };

  const out: string[] = [];
  const names = (label: string, list: string[]): void => {
    const missing = list.filter((n) => !nameSaid(n));
    if (missing.length > 0) out.push(`${label}: ${missing.join(', ')}`);
  };
  names('Marked absent', intent.absentees);
  names('Marked present', intent.presentNames);
  names('Parent SMS for', intent.smsTargets);
  if (intent.marks) {
    names('Marks for', intent.marks.entries.map((e) => e.name));
    const odd = intent.marks.entries.filter((e) => typeof e.value === 'number' && !numbers.has(e.value) && nameSaid(e.name));
    if (odd.length > 0) out.push(`Marks you did not say: ${odd.map((e) => `${e.name} ${e.value}`).join(', ')}`);
  }
  if (!numberSaid(intent.presentCount)) out.push(`Present count ${intent.presentCount}`);
  if (!numberSaid(intent.absentCount)) out.push(`Absent count ${intent.absentCount}`);
  if (!numberSaid(intent.mdmCount)) out.push(`Meal count ${intent.mdmCount}`);
  if (intent.diary && !numberSaid(intent.diary.presentCount)) out.push(`Diary present count ${intent.diary.presentCount}`);
  if ((intent.reviseValue ?? null) !== null && !numberSaid(intent.reviseValue)) out.push(`New value ${intent.reviseValue}`);

  const removals = intent.removeStudents ?? [];
  if (removals.length > 0) {
    const who = removals.map((r) => r.name ?? `roll ${r.roll}`);
    if (!REMOVE_CUE.test(said)) out.push(`Removing ${who.join(', ')} from the register (you did not say remove)`);
    else names('Removing from the register', removals.filter((r) => r.name).map((r) => r.name as string));
  }
  const adds = intent.addStudents ?? [];
  if (adds.length > 0) {
    if (!ADD_CUE.test(said)) out.push(`Adding ${adds.map((a) => a.name).join(', ')} to the register (you did not say add)`);
    else names('Adding to the register', adds.map((a) => a.name));
    for (const a of adds) if (!phoneSaid(a.phone)) out.push(`Phone number ${a.phone} for ${a.name}`);
  }
  for (const u of intent.updateStudents ?? []) {
    const who = u.name ?? `roll ${u.roll}`;
    if (u.name && !nameSaid(u.name)) out.push(`Changing details of ${who}`);
    if (!phoneSaid(u.phone)) out.push(`Phone number ${u.phone} for ${who}`);
  }
  for (const e of intent.edits ?? []) {
    if (e.op === 'removeColumn' && !REMOVE_CUE.test(said)) out.push(`Deleting the column “${e.column}” (you did not say delete)`);
    else if ((e.op === 'addColumn' || e.op === 'addSheet') && !ADD_CUE.test(said)) out.push(e.op === 'addColumn' ? `Adding a column “${e.column}”` : `Adding a tab “${e.sheet}”`);
    else if (e.op === 'renameColumn' && !RENAME_CUE.test(said)) out.push(`Renaming the column “${e.column}” to “${e.newName}”`);
    else if (e.op === 'setCell') {
      const value = e.value;
      const valueSaid =
        value === null || value === ''
          ? true
          : typeof value === 'number' || /^\d+(?:\.\d+)?$/.test(String(value).trim())
            ? numbers.has(Number(value)) || digitRun.includes(String(value).replace(/\D/g, ''))
            : normName(String(value)).split(' ').filter((t) => t.length >= 2).every((t) => heardIn(saidWords, t));
      if (!nameSaid(e.row)) out.push(`Changing “${e.column}” for ${e.row}`);
      else if (!valueSaid) out.push(`Setting ${e.row}'s “${e.column}” to ${String(value)}`);
    }
  }
  return { unverified: out };
}
