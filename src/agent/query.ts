import { toDisplayDate, toISODate } from '../lib/dates';
import type { AttendanceHistory, Workbook } from '../types';
import { hasMealsTab, mealsRecorded } from '../lib/attendanceDraft';
import { rosterOf } from '../lib/studentHistory';
import { matchName } from './fuzzy';
import { canonicalize, extractClass } from './normalize';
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

/** Use the selected register day for a daily briefing. An explicit date always takes priority. */
export function detectRegisterQuery(transcript: string, now: Date, selectedDate = toISODate(now)): RegisterQuery | null {
  const text = romanize(transcript).toLowerCase().replace(/[’`]/g, "'");
  const words = canonicalize(text);
  const asksCount = /\b(?:how many|kitne|kitni|kitna|enni|entha mandi|enta mandi|entamandi)\b/.test(text);
  const withoutDate = extractClass(text).rest.replace(ISO_DATE, ' ').replace(DMY_DATE, ' ')
    .replace(DAY_BEFORE, ' ').replace(YESTERDAY, ' ').replace(TODAY, ' ').replace(/[,?.!]/g, ' ').trim();
  const named = /^(?:was|is|kya)\s+([\p{L} ]+?)\s+(?:marked\s+)?(?:absent|present|here|haazir|hazir)\b/iu.exec(withoutDate);
  let type: RegisterQuery['type'];
  if (/\b(?:(?:class|register|attendance|daily|day|today|yesterday|aaj ka|ee roju) summary|summary (?:for|of) (?:today|yesterday|the class)|what(?: is)? left to (?:do|enter))\b/.test(words)) type = 'summary';
  else if (/\b(?:who|which|how many|kaun|evaru)\b/.test(text) && /\b(?:unmarked|not (?:yet )?marked|still to mark)\b/.test(text)) type = 'unmarked';
  else if (asksCount && /\bmdm\b/.test(words)) type = 'meals';
  else if (named && !/^(?:anyone|anybody|everyone|everybody|someone|any students?)$/i.test(named[1].trim())) type = 'student-status';
  else if (QUESTION_RE.test(text)) type = 'absentees';
  else if (asksCount && /\bpresent\b/.test(words)) type = 'present-count';
  else return null;
  const unspecifiedDay = /\b(?:last|next|week|month|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|on)\b/.test(text);
  let day = type === 'absentees' || unspecifiedDay ? '' : selectedDate;
  const iso = ISO_DATE.exec(text);
  const dmy = DMY_DATE.exec(text);
  if (iso) day = `${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}`;
  else if (dmy) day = `${dmy[3] ?? now.getFullYear()}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  else if (DAY_BEFORE.test(text)) day = 'day-before-yesterday';
  else if (YESTERDAY.test(text)) day = 'yesterday';
  else if (TODAY.test(text)) day = 'today';
  return type === 'student-status' && named ? { type, day, student: named[1].trim() } : { type, day };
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
  return changeDate(transcript, now).date;
}

export function changeDate(transcript: string, now: Date): { date: string | null; problem?: string } {
  const text = romanize(transcript).toLowerCase().replace(/[’`]/g, "'");
  if (detectRegisterQuery(text, now) || ASKING_RE.test(text)) return { date: null };
  if (!/\b(?:absent|present|mdm)\b/.test(canonicalize(text))) return { date: null };
  const future = 'Attendance and meals can be recorded for today or an earlier date. Please repeat the update with the intended date.';
  if (/\b(?:tomorrow|repu)\b/.test(text)) return { date: null, problem: future };
  let day: string;
  const iso = ISO_DATE.exec(text);
  const dmy = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(text);
  if (iso) day = `${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}`;
  else if (dmy) day = `${dmy[3]}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  else if (DAY_BEFORE.test(text)) day = 'day-before-yesterday';
  else if (YESTERDAY.test(text)) day = 'yesterday';
  else if (TODAY.test(text)) day = 'today';
  else return { date: null };
  const resolved = resolveQueryDate(day, now);
  if (!resolved) return { date: null, problem: 'That calendar date does not exist. Please repeat the update with the intended date.' };
  if (resolved.iso > toISODate(now)) return { date: null, problem: future };
  return { date: resolved.iso };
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
  status: 'recorded' | 'none' | 'needs-day' | 'needs-name';
  absent: string[];
}

export function answerRegisterQuery(query: RegisterQuery, history: AttendanceHistory, workbook: Workbook, now: Date): QueryAnswer {
  const classLabel = workbook.classLabel;
  const cls = classLabel ? `Class ${classLabel}` : 'this class';
  const resolved = resolveQueryDate(query.day, now);
  if (!resolved) {
    return {
      title: 'Which day?',
      text: 'Ask again with one day, such as “yesterday”, or give the date as day, month and year.',
      date: null,
      status: 'needs-day',
      absent: [],
    };
  }
  const [y, m, d] = resolved.iso.split('-').map(Number);
  const shown = toDisplayDate(new Date(y, m - 1, d));
  const when = resolved.words ? `${shown} (${resolved.words})` : shown;
  const day = history[resolved.iso];
  if (query.type === 'student-status') {
    const roster = [...new Set([...Object.keys(day ?? {}), ...rosterOf(workbook).map((s) => s.name)])];
    const match = matchName(query.student ?? '', roster.map((name, rowIndex) => ({ key: name, name, rowIndex, roll: '' })));
    const base = { title: `${cls} · ${when}`, date: resolved.iso, absent: [] };
    if (match.kind !== 'resolved') {
      const names = match.kind === 'ambiguous' ? match.candidates.map((c) => c.entry.name).join(' or ') : '';
      return { ...base, text: names ? `Which student? Ask again with the full name: ${names}.` : 'Please ask again with the name from the register.', status: 'needs-name' };
    }
    const name = match.entry.name;
    const mark = day?.[name];
    return { ...base, text: mark ? `${name} was marked ${mark.toLowerCase()}.` : `No attendance mark is saved for ${name} on this date.`, status: mark ? 'recorded' : 'none' };
  }
  const marked = day ? Object.values(day).filter((s) => s === 'Present' || s === 'Absent').length : 0;
  const absent = Object.entries(day ?? {}).filter(([, s]) => s === 'Absent').map(([name]) => name);
  const present = marked - absent.length;
  const unmarkedNames = Object.entries(day ?? {}).filter(([, s]) => s === '').map(([name]) => name);
  if (query.type !== 'absentees') {
    const attendance = marked ? `${present} present, ${absent.length} absent, ${unmarkedNames.length} unmarked.` : 'Attendance has not been recorded.';
    const meals = mealsRecorded(workbook, resolved.iso);
    const mealText = meals !== null ? `${meals} meals recorded.` : hasMealsTab(workbook) ? 'Meals have not been entered.' : 'This register has no meal sheet.';
    const replies = {
      summary: `${attendance} ${mealText}`,
      meals: mealText,
      'present-count': attendance,
      unmarked: !marked ? attendance : unmarkedNames.length ? `${unmarkedNames.length} unmarked: ${unmarkedNames.join(', ')}.` : 'Every student in this roll call has been marked.',
    };
    const recorded = query.type === 'meals' ? meals !== null : marked > 0 || (query.type === 'summary' && meals !== null);
    return { title: `${cls} · ${when}`, text: replies[query.type], date: resolved.iso, status: recorded ? 'recorded' : 'none', absent };
  }
  if (!day || marked === 0) {
    return {
      title: `No attendance record for ${when}`,
      text: `${cls} has no attendance saved for ${shown}, so I can't say who was absent. Pick that date in the date bar to fill it in.`,
      date: resolved.iso,
      status: 'none',
      absent: [],
    };
  }
  const unmarked = Object.keys(day).length - marked;
  const tail = unmarked > 0 ? ` ${unmarked} not marked.` : '';
  return {
    title: absent.length === 0 && unmarked === 0 ? `Nobody was absent on ${when}` : `Absent on ${when}: ${absent.length}`,
    text:
      absent.length === 0
        ? `${cls}: attendance was taken and all ${present} marked students were present.${tail}`
        : `${cls}: ${absent.join(', ')}. ${present} present.${tail}`,
    date: resolved.iso,
    status: 'recorded',
    absent,
  };
}
