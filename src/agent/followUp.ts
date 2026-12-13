import { normName, scoreName } from './fuzzy';
import type { ParserContext } from './localParser';
import { parseLocal } from './localParser';
import { spokenFixes } from './voiceReply';
import { romanize } from './translit';
import { isEmptyIntent, type ParsedIntent, type PendingQuestion, type Plan, type StagedState } from './types';

/**
 * Follow-up turns. A teacher rarely repeats a whole command to fix it: they say
 * "sorry, make that 16", "also mark Sita absent" or just "Ravi Teja". This module
 * - describes the pending edit compactly for the parser (never the whole workbook),
 * - merges an addition or correction into the pending intent, keeping everything else,
 * - works out which pending number a bare "make that 16" refers to, or asks.
 * Everything here is pure; the planner still resolves names and validates the result.
 */

const MAX_SUMMARY_LINES = 14;
const MAX_NAMES = 8;

function listNames(names: string[]): string {
  return names.length <= MAX_NAMES ? names.join(', ') : `${names.slice(0, MAX_NAMES).join(', ')} and ${names.length - MAX_NAMES} more`;
}

/** The pending edit in a few plain lines, for the parser's context. */
export function summarizePending(staged: StagedState, plan: Plan): string[] {
  const i = staged.intent;
  const lines: string[] = [];
  if (i.allPresent) lines.push('Attendance: everyone marked present');
  if (plan.stats.attendance && plan.stats.absentNames.length > 0) lines.push(`Attendance: absent = ${listNames(plan.stats.absentNames)}`);
  else if (i.absentees.length > 0) lines.push(`Attendance: absent (as spoken) = ${listNames(i.absentees)}`);
  if (i.presentNames.length > 0) lines.push(`Attendance: present = ${listNames(i.presentNames)}`);
  if (i.presentCount !== null) lines.push(`Present count = ${i.presentCount}`);
  if (i.absentCount !== null) lines.push(`Absent count = ${i.absentCount}`);
  if (i.mdmCount !== null) lines.push(`MDM (meal) count = ${i.mdmCount}`);
  if (i.marks) {
    const what = [i.marks.subject, i.marks.test].filter(Boolean).join(' ') || 'subject/test not said';
    for (const e of i.marks.entries.slice(0, MAX_NAMES)) lines.push(`Marks ${what}: ${e.name} = ${e.value}`);
    if (i.marks.entries.length > MAX_NAMES) lines.push(`Marks ${what}: ${i.marks.entries.length - MAX_NAMES} more entries`);
  }
  if (i.diary) lines.push(`Diary: period ${i.diary.period ?? 'not said'}, topic "${i.diary.topic}"${i.diary.presentCount !== null ? `, present ${i.diary.presentCount}` : ''}`);
  if (i.smsTargets.length > 0 || i.smsAllAbsent) lines.push(`Parent SMS: ${i.smsAllAbsent ? 'all absent students' : listNames(i.smsTargets)}`);
  for (const s of i.addStudents ?? []) lines.push(`Add student ${s.name}${s.roll ? ` roll ${s.roll}` : ''}`);
  for (const s of i.removeStudents ?? []) lines.push(`Remove student ${s.name ?? `roll ${s.roll}`}`);
  for (const s of i.updateStudents ?? []) lines.push(`Update phone for ${s.name ?? `roll ${s.roll}`}`);
  for (const c of plan.structural ?? []) lines.push(c.label);
  for (const e of i.edits ?? []) if (e.op === 'setCell') lines.push(`Set ${e.sheet} / ${e.row} / ${e.column} = ${e.value}`);
  return lines.slice(0, MAX_SUMMARY_LINES);
}

/** The question the preview is waiting on, with its options, or null. */
export function openQuestionText(staged: StagedState, plan: Plan): string | null {
  if (staged.question) {
    const opts = staged.question.options?.map((o) => o.label).join(' | ');
    return opts ? `${staged.question.prompt} Options: ${opts}` : staged.question.prompt;
  }
  const a = plan.ambiguities[0];
  if (!a) {
    const options = plan.warnings.flatMap(spokenFixes).map((f) => f.words);
    return options.length ? `Suggested corrections: ${options.join(' | ')}. Which correction should be applied?` : null;
  }
  return `Which "${a.spoken}"? Options: ${a.candidates.map((c) => c.label).join(' | ')}`;
}

/** Two spoken names for the same child: equal, or one is the other with a surname added. */
export function sameSpokenStudent(a: string, b: string): boolean {
  const x = normName(a).split(' ').filter(Boolean);
  const y = normName(b).split(' ').filter(Boolean);
  if (x.length === 0 || y.length === 0) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w) => long.includes(w));
}

type Kind = 'marks' | 'diary' | 'admin' | 'roster' | 'none';
function kindOf(i: ParsedIntent): Kind {
  if (i.marks) return 'marks';
  if (i.diary) return 'diary';
  if (i.absentees.length || i.presentNames.length || i.allPresent || i.presentCount !== null || i.absentCount !== null || i.mdmCount !== null || i.smsTargets.length || i.smsAllAbsent) return 'admin';
  if (i.addStudents?.length || i.removeStudents?.length || i.updateStudents?.length || i.edits?.length) return 'roster';
  return 'none';
}
const KIND_LABEL: Record<Kind, string> = { marks: 'marks', diary: 'diary entry', admin: 'attendance', roster: 'register change', none: 'change' };

export type MergeResult = { ok: true; intent: ParsedIntent } | { ok: false; reason: string };

/**
 * Folds a follow-up into the pending intent. `add` only adds; `correct` may also move or
 * replace what is there. Nothing the teacher did not mention is dropped.
 */
export function mergeIntent(base: ParsedIntent, delta: ParsedIntent, mode: 'add' | 'correct'): MergeResult {
  const bk = kindOf(base);
  const dk = kindOf(delta);
  // The planner treats a marks or diary command differently from an attendance one, so they can't share one preview.
  if (dk !== 'none' && bk !== 'none' && bk !== dk && [bk, dk].some((k) => k === 'marks' || k === 'diary')) {
    return { ok: false, reason: `That is a ${KIND_LABEL[dk]} update, but the preview holds ${KIND_LABEL[bk]}. Say “confirm” to save the preview first, or “cancel”.` };
  }
  const out: ParsedIntent = {
    ...base,
    absentees: [...base.absentees],
    presentNames: [...base.presentNames],
    smsTargets: [...base.smsTargets],
    unparsed: [],
    turn: undefined,
    clarification: null,
    answer: null,
    reviseValue: null,
    query: null,
  };
  const without = (list: string[], names: string[]): string[] => list.filter((n) => !names.some((m) => sameSpokenStudent(n, m)));
  const union = (list: string[], names: string[]): string[] => [...list, ...names.filter((n) => !list.some((m) => sameSpokenStudent(n, m)))];

  // "Sita nahi, Pooja": Sita leaves the preview altogether before Pooja is added.
  const withdrawn = delta.withdraw ?? [];
  if (withdrawn.length > 0) {
    out.absentees = without(out.absentees, withdrawn);
    out.presentNames = without(out.presentNames, withdrawn);
    out.smsTargets = without(out.smsTargets, withdrawn);
  }
  out.withdraw = undefined;
  // Anything the AI added on its own in either turn still needs the teacher's yes.
  const unverified = [...new Set([...(base.unverified ?? []), ...(delta.unverified ?? [])])];
  out.unverified = unverified.length > 0 ? unverified : undefined;

  if (delta.allPresent) {
    out.allPresent = true;
    out.absentees = [];
  }
  // A child named present is no longer absent, and the other way round - in both modes.
  out.absentees = union(without(out.absentees, delta.presentNames), delta.absentees);
  out.presentNames = union(without(out.presentNames, delta.absentees), delta.presentNames);

  if (delta.presentCount !== null) out.presentCount = delta.presentCount;
  if (delta.absentCount !== null) out.absentCount = delta.absentCount;
  if (delta.mdmCount !== null) out.mdmCount = delta.mdmCount;
  if (delta.classLabel && !out.classLabel) out.classLabel = delta.classLabel;

  if (delta.marks) {
    if (!base.marks) {
      out.marks = { ...delta.marks, entries: [...delta.marks.entries] };
    } else {
      const differs = (a: string | null, b: string | null): boolean => !!a && !!b && normName(a) !== normName(b);
      if (mode === 'add' && (differs(base.marks.subject, delta.marks.subject) || differs(base.marks.test, delta.marks.test))) {
        return { ok: false, reason: 'Those marks are for a different subject or test than the preview. Say “confirm” to save the preview first, or “cancel”.' };
      }
      const entries = base.marks.entries.filter((e) => !withdrawn.some((w) => sameSpokenStudent(e.name, w))).map((e) => ({ ...e }));
      for (const d of delta.marks.entries) {
        const at = entries.findIndex((e) => sameSpokenStudent(e.name, d.name));
        if (at >= 0) entries[at] = { ...entries[at], value: d.value };
        else entries.push({ ...d });
      }
      out.marks = { subject: delta.marks.subject ?? base.marks.subject, test: delta.marks.test ?? base.marks.test, entries };
    }
  }
  if (!delta.marks && base.marks && withdrawn.length > 0) {
    out.marks = { ...base.marks, entries: base.marks.entries.filter((e) => !withdrawn.some((w) => sameSpokenStudent(e.name, w))) };
  }
  if (delta.diary) {
    out.diary = base.diary
      ? {
          period: delta.diary.period ?? base.diary.period,
          topic: delta.diary.topic || base.diary.topic,
          notes: [base.diary.notes, delta.diary.notes].filter(Boolean).join('; '),
          presentCount: delta.diary.presentCount ?? base.diary.presentCount,
        }
      : { ...delta.diary };
  }
  out.smsTargets = union(out.smsTargets, delta.smsTargets);
  out.smsAllAbsent = base.smsAllAbsent || delta.smsAllAbsent;
  out.addStudents = [...(base.addStudents ?? []), ...(delta.addStudents ?? [])];
  out.removeStudents = [...(base.removeStudents ?? []), ...(delta.removeStudents ?? [])];
  out.updateStudents = [...(base.updateStudents ?? []), ...(delta.updateStudents ?? [])];
  out.edits = [...(base.edits ?? []), ...(delta.edits ?? [])];
  return { ok: true, intent: out };
}

/** A pending number that "make that 16" could replace. */
export interface ReviseTarget {
  id: string;
  label: string;
  current: number | string;
}

export function reviseTargets(i: ParsedIntent): ReviseTarget[] {
  const t: ReviseTarget[] = [];
  const what = i.marks ? [i.marks.subject, i.marks.test].filter(Boolean).join(' ') : '';
  i.marks?.entries.forEach((e, n) => t.push({ id: `mark:${n}`, label: `${e.name}'s ${what ? `${what} ` : ''}mark (${e.value})`, current: e.value }));
  if (i.mdmCount !== null) t.push({ id: 'mdm', label: `MDM meal count (${i.mdmCount})`, current: i.mdmCount });
  if (i.presentCount !== null) t.push({ id: 'present', label: `Present count (${i.presentCount})`, current: i.presentCount });
  if (i.absentCount !== null) t.push({ id: 'absent', label: `Absent count (${i.absentCount})`, current: i.absentCount });
  if (i.diary?.presentCount !== null && i.diary?.presentCount !== undefined) t.push({ id: 'diary-present', label: `Diary present count (${i.diary.presentCount})`, current: i.diary.presentCount });
  (i.edits ?? []).forEach((e, n) => {
    if (e.op === 'setCell' && (typeof e.value === 'number' || /^\d+(\.\d+)?$/.test(String(e.value ?? '')))) t.push({ id: `cell:${n}`, label: `${e.row}'s ${e.column} (${e.value})`, current: e.value as number | string });
  });
  return t;
}

export function applyRevision(i: ParsedIntent, targetId: string, value: number): ParsedIntent {
  const [kind, idx] = targetId.split(':');
  const n = Number(idx);
  if (kind === 'mark' && i.marks) return { ...i, marks: { ...i.marks, entries: i.marks.entries.map((e, k) => (k === n ? { ...e, value } : e)) } };
  if (kind === 'mdm') return { ...i, mdmCount: value };
  if (kind === 'present') return { ...i, presentCount: value };
  if (kind === 'absent') return { ...i, absentCount: value };
  if (kind === 'diary-present' && i.diary) return { ...i, diary: { ...i.diary, presentCount: value } };
  if (kind === 'cell' && i.edits) return { ...i, edits: i.edits.map((e, k) => (k === n && e.op === 'setCell' ? { ...e, value } : e)) };
  return i;
}

export function valueQuestion(value: number, targets: ReviseTarget[]): PendingQuestion {
  return {
    kind: 'value',
    value,
    prompt: `Change which one to ${value}?`,
    options: targets.map((t) => ({ id: t.id, label: t.label })),
  };
}

const ORDINAL_WORDS: Array<[RegExp, number]> = [
  [/\b(?:first|pehla|pehli|pahla|modati|1st)\b/, 0],
  [/\b(?:second|doosra|dusra|doosri|rendava|2nd)\b/, 1],
  [/\b(?:third|teesra|tisra|moodava|3rd)\b/, 2],
  [/\b(?:fourth|chautha|nalugava|4th)\b/, 3],
];
const OPTION_HINTS: Record<string, RegExp> = {
  mdm: /\b(?:mdm|meal|meals|khana|bhojan|bhojanam)\b/,
  present: /\bpresent\b/,
  absent: /\babsent\b/,
  'diary-present': /\bdiary\b/,
};

/** Matches a short reply ("Ravi's mark", "MDM", "second one") to one option of a value question. */
export function answerValueQuestion(reply: string, q: PendingQuestion): string | null {
  const options = q.options ?? [];
  const text = normName(romanize(reply));
  if (!text || text.split(' ').length > 8) return null;
  for (const o of options) {
    const hint = OPTION_HINTS[o.id];
    if (hint && hint.test(text)) return o.id;
  }
  const named = options
    .filter((o) => o.id.startsWith('mark:') || o.id.startsWith('cell:'))
    .map((o) => ({ id: o.id, score: scoreName(text.replace(/\b(?:mark|marks|ka|ki|ke|wala|one|the)\b/g, ' ').replace(/\s+/g, ' ').trim(), o.label.split("'s ")[0]) }))
    .sort((a, b) => b.score - a.score);
  if (named[0] && named[0].score >= 0.8 && (!named[1] || named[0].score - named[1].score >= 0.12)) return named[0].id;
  for (const [re, index] of ORDINAL_WORDS) if (re.test(text) && options[index]) return options[index].id;
  return null;
}

const CORRECTION_LEAD = /^\s*(?:sorry|oops|no|nahi|nahin|kaadu|kadu|galat|wrong|correction|actually|wait|i mean|i meant|matlab|not that)\b[\s,.:;!-]*/i;
const ADD_LEAD = /^\s*(?:and also|also|and|aur|plus|inka|inkaa|one more|ek aur|inkokati)\b[\s,.:;-]*/i;
const ADD_ANYWHERE = /\b(?:also|bhi|kuda|as well|too)\b/i;
const BARE_NUMBER = /^(?:(?:please|make|change|set|keep|kar|karo|kar do|kardo|cheyyi|cheyyandi|that|it|this|to|as|usko|isko|adi|idi|is|its)\s+)*(\d+(?:\.\d+)?)(?:\s+(?:kar do|kardo|karo|kar|kijiye|cheyyi|cheyyandi|please|hai|only|instead))*$/i;

/** Every student named in the pending preview, as spoken. */
function pendingNames(i: ParsedIntent): string[] {
  return [...i.absentees, ...i.presentNames, ...i.smsTargets, ...(i.marks?.entries.map((e) => e.name) ?? [])];
}

/** The pending name these spoken words stand for: every word must belong to it ("sita" -> "sita devi"). */
function findPending(words: string, pending: ParsedIntent): string | null {
  const spoken = normName(words).split(' ').filter(Boolean);
  if (spoken.length === 0 || spoken.length > 4) return null;
  for (const name of pendingNames(pending)) {
    const tokens = normName(name).split(' ');
    if (spoken.every((w) => tokens.some((t) => t === w || scoreName(w, t) >= 0.85))) return name;
  }
  return null;
}

const NOT_WORD = '(?:nahi|nahin|nai|not|kaadu|kadu)';
/** "nahi hai" / "nahi aaya" is "is not here", an absence - never a withdrawal. */
const NOT_HERE_TAIL = /^(?:hai|hain|hei|tha|thi|the|aaya|aayi|aaye|aa|here|come|came|present|absent|in)\b/i;
const SWAP_PATTERNS: RegExp[] = [
  // "Sita nahi, Pooja absent" / "Sita not, Pooja"
  new RegExp(`^(?<out>.+?)\\s+${NOT_WORD}\\b[\\s,;.:-]*(?<rest>.*)$`, 'i'),
  // "not Sita, Pooja" / "Sita nahi" said the English way round
  new RegExp(`^(?:not|no)\\s+(?<out>[^,;.:-]+?)\\s*[,;.:-]+\\s*(?<rest>.*)$`, 'i'),
  // "Sita ki jagah Pooja" / "Sita badulu Pooja"
  /^(?<out>.+?)\s+(?:ki jagah|ke badle|ki jagah par|badulu|ku badulu|ki badulu)\s+(?<rest>.*)$/i,
  // "instead of Sita, Pooja"
  /^(?:instead of|in place of)\s+(?<out>[^,;.:-]+?)\s*[,;.:-]+\s*(?<rest>.*)$/i,
];

/**
 * "Sita nahi, Pooja absent" said while a preview is waiting: Sita is taken out of the preview and
 * Pooja goes in (SF-32). It used to add Pooja and keep Sita. Only fires when the withdrawn name is
 * really in the preview, so an ordinary "Ravi nahi aaya" is never read this way.
 *
 * A bare replacement name ("Sita nahi, Pooja") takes the place Sita had: absent if she was absent,
 * her mark if she had one.
 */
export function parseWithdrawal(transcript: string, ctx: ParserContext, pending: ParsedIntent): ParsedIntent | null {
  const plain = romanize(transcript).replace(/[“”"]/g, ' ').replace(/[.!?]+$/, '').trim();
  const lead = CORRECTION_LEAD.exec(plain);
  // "nahi" / "not" open two of the patterns themselves, so they are tried with and without the lead.
  const variants = lead ? [plain, plain.slice(lead[0].length).trim()] : [plain];
  for (const text of variants) {
    for (const re of SWAP_PATTERNS) {
      const m = re.exec(text);
      const out = m?.groups?.out?.trim();
      const rest = m?.groups?.rest?.trim() ?? '';
      if (!out || !rest || NOT_HERE_TAIL.test(rest)) continue;
      const withdrawn = findPending(out.replace(/\b(?:ko|ka|ki|ke|ni|nu|is|was|the)\b/gi, ' '), pending);
      if (!withdrawn) continue;
      const delta = parseLocal(rest, ctx);
      if (!isEmptyIntent(delta)) return { ...delta, withdraw: [withdrawn], turn: 'correct' };
      // Only a name followed: it takes the withdrawn student's place.
      const names = delta.unparsed.filter((w) => /[a-z]/i.test(w));
      if (names.length === 0) continue;
      const same = (n: string): boolean => sameSpokenStudent(n, withdrawn);
      const swap: ParsedIntent = { ...delta, unparsed: [], withdraw: [withdrawn], turn: 'correct' };
      if (pending.absentees.some(same)) swap.absentees = names;
      if (pending.presentNames.some(same)) swap.presentNames = names;
      if (pending.smsTargets.some(same)) swap.smsTargets = names;
      const mark = pending.marks?.entries.find((e) => same(e.name));
      if (mark && pending.marks) swap.marks = { subject: pending.marks.subject, test: pending.marks.test, entries: names.map((name) => ({ ...mark, name })) };
      return swap;
    }
  }
  return null;
}

/**
 * On-device reading of a follow-up, used when no AI key is set or the AI could not be reached.
 * Only clear cue words count ("sorry", "also", "aur"); anything else is a fresh command.
 */
export function parseLocalTurn(rawTranscript: string, ctx: ParserContext, hasPending: boolean, pending: ParsedIntent | null = null): ParsedIntent {
  if (!hasPending) return parseLocal(rawTranscript, ctx);
  const transcript = romanize(rawTranscript);
  if (pending) {
    const swap = parseWithdrawal(transcript, ctx, pending);
    if (swap) return swap;
  }
  const plain = transcript.replace(/[“”"]/g, ' ').trim();
  const correction = CORRECTION_LEAD.exec(plain);
  const rest = (correction ? plain.slice(correction[0].length) : plain).replace(/[.!?]+$/, '').trim();
  const bare = BARE_NUMBER.exec(rest.toLowerCase());
  if (bare && (correction || /\b(?:make|change|that|it|usko|isko|adi)\b/i.test(rest))) {
    const intent = parseLocal('', ctx);
    return { ...intent, turn: 'correct', reviseValue: Number(bare[1]) };
  }
  if (correction) {
    const intent = parseLocal(rest, ctx);
    if (!isEmptyIntent(intent)) return { ...intent, turn: 'correct' };
  }
  const add = ADD_LEAD.exec(plain);
  if (add || ADD_ANYWHERE.test(plain)) {
    const intent = parseLocal(add ? plain.slice(add[0].length) : plain, ctx);
    if (!isEmptyIntent(intent)) return { ...intent, turn: 'add' };
  }
  return parseLocal(transcript, ctx);
}
