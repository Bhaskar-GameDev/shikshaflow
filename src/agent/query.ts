import { toDisplayDate, toISODate } from '../lib/dates';
import type { AttendanceHistory } from '../types';
import { canonicalize } from './normalize';
import { romanize } from './translit';
import type { RegisterQuery } from './types';

/**
 * Read-only questions about the register, answered from the dated attendance records on
 * this device. Asking never stages or writes anything.
 */

const WHO = '(?:who|which (?:students?|children|kids)|kaun|kon|kaun kaun|kis kis|evaru|evarevaru|yevaru)';
const ABSENT = "(?:absent|not present|missing|didn'?t come|did not come|not come|nahi aaya|nahi aaye|nahi aayi|nahin aaya|nahin aaye|gair ?haazir|raledu|raaledu|ra ledu)";
/** "How many…", "Was Ravi…?", "Kya Ravi … tha?": counts and yes/no questions are read-only too. */
const ASKS = "(?:how many|kitne|kitni|entha mandi|enta mandi|enni|was|were|is|did|kya)";
const QUESTION_RE = new RegExp(
  `\\b${WHO}\\b.*\\b${ABSENT}\\b|\\b${ABSENT}\\b.*\\b${WHO}\\b|^\\s*(?:list|show|tell me)\\b.*\\babsent(?:ees)?\\b|^\\s*${ASKS}\\b.*\\b${ABSENT}\\b|\\b${ABSENT}\\b[^.!]*\\?\\s*$`,
  'i',
);

const DAY_BEFORE = /\b(?:day before yesterday|parso|parson|monna)\b/i;
const YESTERDAY = /\b(?:yesterday|kal|ninna)\b/i;
const TODAY = /\b(?:today|aaj|ivala|ivvala|eeroju|ee roju|nedu)\b/i;
const ISO_DATE = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/;
const DMY_DATE = /\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}))?\b/;

const pad = (n: number): string => String(n).padStart(2, '0');

/** Recognises "Who was absent yesterday?" and its Hinglish / Telugu-English forms. */
export function detectRegisterQuery(transcript: string, now: Date): RegisterQuery | null {
  const text = romanize(transcript).toLowerCase().replace(/[’`]/g, "'");
  if (!QUESTION_RE.test(text)) return null;
  const iso = ISO_DATE.exec(text);
  if (iso) return { type: 'absentees', day: `${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}` };
  const dmy = DMY_DATE.exec(text);
  if (dmy) return { type: 'absentees', day: `${dmy[3] ?? now.getFullYear()}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}` };
  if (DAY_BEFORE.test(text)) return { type: 'absentees', day: 'day-before-yesterday' };
  if (YESTERDAY.test(text)) return { type: 'absentees', day: 'yesterday' };
  if (TODAY.test(text)) return { type: 'absentees', day: 'today' };
  // No day said: do not guess one.
  return { type: 'absentees', day: '' };
}

/** Interrogatives that make a day word part of a question, not a backdated change. */
const ASKING_RE = /\?|\b(?:who|kaun|kon|kaun kaun|kis kis|evaru|evarevaru|yevaru|kitne|kitni|how many|entha mandi|enta mandi|entha|enta|enni)\b/i;

/**
 * The day a CHANGE command names, if any. Today has the highest preference: a register entry
 * goes to the date on screen (today, unless the teacher picked one) except when the command
 * itself names the day - "kal Ravi absent tha" / "Ravi was absent yesterday" / "parson MDM 25" /
 * "Ravi absent on 05/12/2026" write to that day. Only attendance and meal commands move (a
 * diary note about "kal" usually means tomorrow), a question never moves the register, and a
 * future day is never written.
 */
export function spokenChangeDay(transcript: string, now: Date): string | null {
  const text = romanize(transcript).toLowerCase().replace(/[’`]/g, "'");
  if (QUESTION_RE.test(text) || ASKING_RE.test(text)) return null;
  if (!/\b(?:absent|present|mdm)\b/.test(canonicalize(text))) return null;
  let day: string;
  const iso = ISO_DATE.exec(text);
  const dmy = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(text);
  if (iso) day = `${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}`;
  else if (dmy) day = `${dmy[3]}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  else if (DAY_BEFORE.test(text)) day = 'day-before-yesterday';
  else if (YESTERDAY.test(text)) day = 'yesterday';
  else if (TODAY.test(text)) day = 'today';
  else return null;
  const resolved = resolveQueryDate(day, now);
  if (!resolved || resolved.iso > toISODate(now)) return null;
  return resolved.iso;
}

/** Turns "yesterday" into a calendar date, counted from the real current day. */
export function resolveQueryDate(day: string, now: Date): { iso: string; words: string } | null {
  const shift = (n: number): string => toISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  if (day === 'today') return { iso: shift(0), words: 'today' };
  if (day === 'yesterday') return { iso: shift(1), words: 'yesterday' };
  if (day === 'day-before-yesterday') return { iso: shift(2), words: 'the day before yesterday' };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (toISODate(d) !== day) return null;
  return { iso: day, words: '' };
}

export interface QueryAnswer {
  title: string;
  text: string;
  /** The resolved date, or null when the question did not say which day. */
  date: string | null;
  /** recorded: the day has attendance. none: no attendance record for that day. */
  status: 'recorded' | 'none' | 'needs-day';
  absent: string[];
}

export function answerRegisterQuery(query: RegisterQuery, history: AttendanceHistory, classLabel: string, now: Date): QueryAnswer {
  const cls = classLabel ? `Class ${classLabel}` : 'this class';
  const resolved = resolveQueryDate(query.day, now);
  if (!resolved) {
    return {
      title: 'Which day?',
      text: 'Say the day, for example “Who was absent yesterday?” or “Who was absent on 28-11-2026?”.',
      date: null,
      status: 'needs-day',
      absent: [],
    };
  }
  const [y, m, d] = resolved.iso.split('-').map(Number);
  const shown = toDisplayDate(new Date(y, m - 1, d));
  const when = resolved.words ? `${shown} (${resolved.words})` : shown;
  const day = history[resolved.iso];
  const marked = day ? Object.values(day).filter((s) => s === 'Present' || s === 'Absent').length : 0;
  if (!day || marked === 0) {
    return {
      title: `No attendance record for ${when}`,
      text: `${cls} has no attendance saved for ${shown}, so I can't say who was absent. Pick that date in the date bar to fill it in.`,
      date: resolved.iso,
      status: 'none',
      absent: [],
    };
  }
  const absent = Object.entries(day).filter(([, s]) => s === 'Absent').map(([name]) => name);
  const present = Object.values(day).filter((s) => s === 'Present').length;
  const unmarked = Object.keys(day).length - marked;
  const tail = unmarked > 0 ? ` ${unmarked} not marked.` : '';
  return {
    title: absent.length === 0 ? `Nobody was absent on ${when}` : `Absent on ${when}: ${absent.length}`,
    text:
      absent.length === 0
        ? `${cls}: attendance was taken and all ${present} marked students were present.${tail}`
        : `${cls}: ${absent.join(', ')}. ${present} present.${tail}`,
    date: resolved.iso,
    status: 'recorded',
    absent,
  };
}
