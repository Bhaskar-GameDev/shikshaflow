import type { Lang } from '../types';
import { segmentNames } from './fuzzy';
import { nativeScript, romanize } from './translit';
import {
  canonicalize,
  detectSpokenDay,
  extractClass,
  extractPeriod,
  extractTest,
  tokenize,
  wordToNumber,
  NUMBER_WORD_PATTERN,
  type Token,
} from './normalize';
import {
  emptyIntent,
  type AgentCommand,
  type DiaryIntent,
  type MarkValue,
  type ParsedIntent,
  type StudentAddIntent,
  type StudentRemoveIntent,
  type StudentUpdateIntent,
} from './types';

/**
 * Zero-key local parser. Deterministic TypeScript, no network, no API key:
 * this is what makes ShikshaFlow usable in a school with no connectivity.
 *
 * Speech-to-text (Sarvam, the browser mic, a dictation app) rarely emits punctuation, so the
 * parser is a keyword-driven state machine over tokens rather than a
 * comma-splitter. "ravi kumar aur sita absent hain 10 present mdm 9" parses the
 * same with or without commas.
 */

export interface ParserContext {
  /** Full student names from the workbook, used to split runs of names. */
  rosterNames: string[];
  /** Individual lowercase name words, protected from number-word conversion. */
  nameTokens: ReadonlySet<string>;
  /** Lowercase first words of the marks columns in the loaded workbook (e.g. "maths", "science"). */
  subjectHints: string[];
}

export const EMPTY_CONTEXT: ParserContext = { rosterNames: [], nameTokens: new Set(), subjectHints: [] };

const CONJUNCTIONS = new Set(['aur', 'and', 'mariyu', 'tatha', 'evam', 'plus', 'or', 'ya']);

/**
 * "All present except Ravi" / "Ravi ko chhod ke sab present" / "Ravi tappa andaru vacharu":
 * the names next to one of these words are the absentees of an all-present roll call.
 */
const EXCEPT_WORDS = new Set([
  'except', 'excluding', 'besides', 'siwa', 'siwaay', 'siwaye', 'siway', 'sivay', 'sivaay', 'sivaa', 'minus',
  'chhod', 'chhodke', 'chhodkar', 'chod', 'chodke', 'chodkar', 'chhodkr', 'tappa', 'thappa',
]);

const ALL_WORDS = new Set([
  'sab', 'sabhi', 'sabke', 'sabko', 'sare', 'saare', 'all', 'andaru', 'andariki', 'everyone', 'everybody',
  'poori', 'poora', 'pura', 'entire', 'full',
]);

const STOP = new Set([
  // Hindi / Hinglish glue
  'hain', 'hai', 'ho', 'tha', 'thi', 'the', 'hoga', 'ko', 'ke', 'ki', 'ka', 'kaa', 'bhi', 'hi', 'to', 'toh',
  'aaj', 'kal', 'ne', 'se', 'par', 'pe', 'mein', 'me', 'main', 'mai', 'ye', 'yeh', 'wo', 'woh', 'unke', 'uske',
  'unka', 'uska', 'inke', 'iske', 'wale', 'walon', 'walo', 'ghar', 'phir', 'fir', 'baaki', 'hui', 'hua', 'hue',
  'gaya', 'gaye', 'gayi', 'raha', 'rahe', 'rahi', 'kar', 'karo', 'kardo', 'karna', 'kijiye', 'kariye', 'dijiye',
  'de', 'dena', 'dedo', 'do', 'bhejo', 'bhej', 'bhejna', 'bhejdo', 'lagao', 'laga', 'likho', 'likh', 'ji',
  'bacche', 'bachche', 'baccha', 'bachcha', 'bacha', 'bache', 'log', 'sankhya', 'hajri', 'haziri', 'haazri',
  'chutti', 'kul', 'sirf', 'bas', 'abhi', 'jaldi', 'kripya', 'zara',
  // Telugu / Tenglish glue
  'lo', 'ku', 'ni', 'nu', 'kuda', 'eeroju', 'ee', 'roju', 'ninna', 'pillalu', 'pillalaki', 'pillalaku', 'mandi',
  'cheyyi', 'cheyyandi', 'chey', 'cheyandi', 'pampu', 'pampandi', 'pampinchu', 'pampinchandi', 'tallidandrulu',
  'tallidandrulaki', 'tallidandrulaku', 'vaalla', 'valla', 'vari', 'idi', 'adi', 'aa', 'unnaru', 'unnadu',
  'undi', 'ayyaru', 'ayyadu', 'ayyindi', 'garu', 'dayachesi', 'mottham', 'mottam',
  // English glue
  'today', 'students', 'student', 'members', 'children', 'child', 'kids', 'total', 'count', 'number', 'is',
  'are', 'was', 'were', 'be', 'been', 'of', 'for', 'in', 'on', 'at', 'a', 'an', 'please', 'plz', 'send',
  'parents', 'parent', 'father', 'mother', 'papa', 'mummy', 'amma', 'nanna', 'mata', 'pita', 'pitaji',
  'mataji', 'guardian', 'sir', 'madam', 'attendance', 'update', 'mark', 'note', 'enter', 'entry', 'record',
  'with', 'from', 'that', 'this', 'these', 'those', 'then', 'also', 'rest', 'remaining', 'others', 'other',
  'school', 'section', 'roll', 'no', 'hello', 'hey', 'ok', 'okay', 'agent', 'shikshaflow', 'meal', 'meals',
  'their', 'his', 'her', 'has', 'have', 'had', 'got', 'it', 'only', 'just', 'them', 'him',
  'register', 'sheet', 'tab', 'excel', 'boys', 'girls', 'i', 'we', 'my', 'our',
  'give', 'gave', 'gets', 'put', 'make', 'ivala', 'ivvala', 'nedu', 'here', 'came', 'come', 'did', 'not',
  'sorry', 'oops', 'actually', 'correction', 'wait',
  // "absent nahi hai, aaya hai" / "absent tha lekin ab aa gaya": connective words, never names.
  'aaya', 'aayi', 'aaye', 'aa', 'ab', 'lekin', 'magar', 'but', 'kani', 'kaani', 'kya', 'yesterday',
  'tomorrow', 'parso', 'parson', 'monna', 'repu',
]);

const MARKS_STOP = new Set([
  'marks', 'marksu', 'markulu', 'ank', 'score', 'scores', 'scored', 'mila', 'mile', 'mili', 'aaye', 'aaya',
  'aayi', 'laya', 'laye', 'vachayi', 'vachindi', 'obtained', 'unit', 'test', 'exam', 'ut', 'max', 'out',
  'paper', 'subject', 'result', 'results',
]);

const MARKS_TRIGGER = /\b(marks|marksu|markulu|ank|scores?)\b/;

const SUBJECTS: { label: string; words: string[] }[] = [
  { label: 'Maths', words: ['maths', 'math', 'mathematics', 'ganit', 'ganitam', 'lekkalu'] },
  { label: 'Science', words: ['science', 'vigyan', 'vignanam', 'sci'] },
  { label: 'English', words: ['english', 'angrezi', 'eng'] },
  { label: 'Hindi', words: ['hindi'] },
  { label: 'Telugu', words: ['telugu'] },
  { label: 'Social', words: ['social', 'sst', 'samajik'] },
  { label: 'EVS', words: ['evs'] },
];

const DIARY_TRIGGER =
  /\b(diary|topic|chapter|lesson|paath|padhaya|padhai|sikhaya|taught|teach|covered|cheppanu|cheppamu|bodhinchanu|syllabus|revision)\b/;

const HINDI_MARKERS = new Set([
  'hain', 'hai', 'aur', 'ko', 'ke', 'ka', 'bhejo', 'kiya', 'nahi', 'aaya', 'bacche', 'sab', 'aaj', 'karo',
  'kar', 'wapas', 'ne', 'mein', 'gaya', 'bhej', 'padhaya', 'tha', 'the', 'thi', 'liye',
]);
const TELUGU_MARKERS = new Set([
  'lo', 'raledu', 'ledu', 'andaru', 'mariyu', 'pampu', 'pampandi', 'cheyyi', 'cheyyandi', 'cheppanu',
  'vacharu', 'ayyindi', 'pillalu', 'mandi', 'eeroju', 'marksu', 'kuda', 'garu', 'tallidandrulaki', 'chesanu',
  'unnaru', 'andariki', 'ku', 'ni',
]);

/** Guesses the teacher's language from function words, to pick the parent-SMS language. */
export function detectLanguage(text: string): Lang {
  // Native script settles it: Devanagari is Hindi, Telugu script is Telugu.
  const script = nativeScript(text);
  if (script) return script;
  let hi = 0;
  let te = 0;
  for (const w of text.toLowerCase().split(/[^a-z]+/)) {
    if (HINDI_MARKERS.has(w)) hi++;
    if (TELUGU_MARKERS.has(w)) te++;
  }
  if (te > 0 && te >= hi) return 'te';
  if (hi > 0) return 'hi';
  return 'en';
}

const CONFIRM_RE =
  /^(?:(?:ok|okay|haan|han|ha|yes|ji|theek hai|thik hai|sahi hai)\s+)*(?:confirm(?:ed)?|save|pakka|sahi hai|theek hai|thik hai|haan|han|yes|avunu|sare|done|ok|okay|update)(?:\s+(?:karo|kar do|kardo|cheyyi|cheyyandi|kijiye|please|hai|it|sheet|and update sheet|update sheet))*$/;
const UNDO_RE = /^(?:undo|wapas|revert|venakki|galat)(?:\s+(?:lo|karo|kar do|hai|cheyyi|last commit|last|it|that))*$/;
const CANCEL_RE = /^(?:cancel|radd|discard|nahi|no|vaddu|rehne do|chhodo)(?:\s+(?:karo|kar do|cheyyi|it|this))*$/;

/** Recognises short spoken control words: "Confirm", "haan theek hai", "undo", "cancel karo". */
export function detectCommand(transcript: string): AgentCommand | null {
  const text = romanize(transcript)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.split(' ').length > 6) return null;
  if (CONFIRM_RE.test(text)) return 'confirm';
  if (UNDO_RE.test(text)) return 'undo';
  if (CANCEL_RE.test(text)) return 'cancel';
  return null;
}

function detectSubject(canonical: string, hints: string[]): { label: string; words: Set<string> } | null {
  const words = new Set(canonical.split(/[^a-z]+/));
  for (const s of SUBJECTS) {
    if (s.words.some((w) => words.has(w))) return { label: s.label, words: new Set(s.words) };
  }
  for (const hint of hints) {
    if (hint.length >= 3 && words.has(hint)) {
      return { label: hint.charAt(0).toUpperCase() + hint.slice(1), words: new Set([hint]) };
    }
  }
  return null;
}

/** Collects runs of name words; conjunctions and commas split one student from the next. */
class NameBuffer {
  private groups: string[][] = [[]];
  constructor(private readonly rosterNames: string[]) {}
  push(word: string): void {
    this.groups[this.groups.length - 1].push(word);
  }
  split(): void {
    if (this.groups[this.groups.length - 1].length > 0) this.groups.push([]);
  }
  get hasNames(): boolean {
    return this.groups.some((g) => g.length > 0);
  }
  take(): string[] {
    const names = this.groups.filter((g) => g.length > 0).flatMap((g) => segmentNames(g, this.rosterNames));
    this.groups = [[]];
    return names;
  }
}

function nextSignificant(tokens: Token[], from: number): Token | null {
  for (let i = from; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'sep') continue;
    if (t.type === 'word' && STOP.has(t.value)) continue;
    return t;
  }
  return null;
}

function pushUnique(target: string[], names: string[]): void {
  for (const n of names) if (!target.includes(n)) target.push(n);
}

/** Attendance / MDM / SMS commands. */
function parseAdmin(tokens: Token[], intent: ParsedIntent, ctx: ParserContext): void {
  const names = new NameBuffer(ctx.rosterNames);
  let pendingNum: number | null = null;
  let awaitingNum: 'present' | 'mdm' | null = null;
  let awaitingNames: 'absent' | 'sms' | null = null;
  let allFlag = false;
  /** "roll (number) 5": the next number is a roll number, not a count. */
  let rollNext = false;

  const assignNames = (role: 'absent' | 'sms', list: string[]): void => {
    pushUnique(role === 'absent' ? intent.absentees : intent.smsTargets, list);
  };
  /** A keyword closes any "absent: <names>" / "sms to <names>" list that came before it. */
  const closeAwaiting = (): void => {
    if (awaitingNames && names.hasNames) assignNames(awaitingNames, names.take());
    else if (awaitingNames === 'sms') intent.smsAllAbsent = true;
    awaitingNames = null;
  };

  tokens.forEach((token, i) => {
    if (token.type === 'sep') {
      names.split();
      return;
    }
    if (token.type === 'num') {
      if (rollNext) {
        // A roll number names one student: kept as its own name, resolved by roll in the planner.
        rollNext = false;
        names.split();
        names.push(`roll#${token.value}`);
        names.split();
        return;
      }
      if (awaitingNum === 'present') intent.presentCount = token.value;
      else if (awaitingNum === 'mdm') intent.mdmCount = token.value;
      else {
        if (pendingNum !== null) intent.unparsed.push(String(pendingNum));
        pendingNum = token.value;
      }
      if (awaitingNum) awaitingNum = null;
      return;
    }
    const word = token.value;
    if (word === 'roll') {
      rollNext = true;
      return;
    }
    if (rollNext && (word === 'number' || word === 'no' || word === 'num' || word === 'nambar')) return;
    rollNext = false;
    if (EXCEPT_WORDS.has(word)) {
      // Names already said are the exceptions ("Sita ko chhod ke sab present"); otherwise the
      // names that follow are ("all present except Ravi Kumar").
      if (awaitingNames && awaitingNames !== 'absent') closeAwaiting();
      if (names.hasNames) {
        assignNames('absent', names.take());
        awaitingNames = null;
      } else {
        awaitingNames = 'absent';
      }
      return;
    }
    if (word === 'absent') {
      if (awaitingNames === 'sms' && !names.hasNames) {
        // "sms bhejo absent walon ko" -> message every absentee.
        intent.smsAllAbsent = true;
        awaitingNames = null;
        return;
      }
      closeAwaiting();
      let used = false;
      if (names.hasNames) {
        assignNames('absent', names.take());
        used = true;
      }
      if (pendingNum !== null) {
        intent.absentCount = pendingNum;
        pendingNum = null;
        used = true;
      }
      if (!used) awaitingNames = 'absent';
      return;
    }
    if (word === 'present') {
      closeAwaiting();
      if (pendingNum !== null) {
        intent.presentCount = pendingNum;
        pendingNum = null;
      } else if (allFlag) {
        intent.allPresent = true;
        allFlag = false;
      } else if (names.hasNames) {
        pushUnique(intent.presentNames, names.take());
      } else {
        awaitingNum = 'present';
      }
      return;
    }
    if (word === 'mdm') {
      closeAwaiting();
      const next = nextSignificant(tokens, i + 1);
      if (pendingNum !== null && !(next && next.type === 'num')) {
        intent.mdmCount = pendingNum;
        pendingNum = null;
      } else {
        awaitingNum = 'mdm';
      }
      return;
    }
    if (word === 'sms') {
      if (awaitingNames === 'absent' && !names.hasNames) {
        // "absent students ke parents ko sms" -> message every absentee.
        intent.smsAllAbsent = true;
        awaitingNames = null;
        return;
      }
      closeAwaiting();
      if (allFlag) {
        intent.smsAllAbsent = true;
        allFlag = false;
      } else if (names.hasNames) {
        assignNames('sms', names.take());
      } else {
        awaitingNames = 'sms';
      }
      return;
    }
    if (ALL_WORDS.has(word)) {
      allFlag = true;
      return;
    }
    if (CONJUNCTIONS.has(word)) {
      names.split();
      return;
    }
    if (STOP.has(word)) return;
    names.push(word);
  });

  closeAwaiting();
  if (names.hasNames) intent.unparsed.push(...names.take());
  if (pendingNum !== null) intent.unparsed.push(String(pendingNum));
}

/** "Maths marks: Ravi Kumar 18, Seeta 20, Arjun absent" */
function parseMarks(tokens: Token[], intent: ParsedIntent, ctx: ParserContext, subjectWords: Set<string>): void {
  const marks = intent.marks;
  if (!marks) return;
  const names = new NameBuffer(ctx.rosterNames);
  /** A mark spoken before its student: "18 Ravi Kumar ko". */
  let leadingValue: MarkValue | null = null;

  let outOf: number | null = null;
  const record = (value: MarkValue): void => {
    for (const name of names.take()) marks.entries.push(outOf !== null ? { name, value, outOf } : { name, value });
    outOf = null;
  };
  const flushLeading = (): void => {
    if (leadingValue !== null && names.hasNames) {
      record(leadingValue);
      leadingValue = null;
    }
  };

  for (const token of tokens) {
    if (token.type === 'sep') {
      flushLeading();
      names.split();
      continue;
    }
    if (token.type === 'num') {
      if (leadingValue !== null && names.hasNames) {
        flushLeading();
        leadingValue = token.value;
      } else if (names.hasNames) {
        outOf = token.outOf;
        record(token.value);
      } else {
        leadingValue = token.value;
      }
      continue;
    }
    const word = token.value;
    if (word === 'absent' || word === 'ab') {
      if (names.hasNames) record('AB');
      continue;
    }
    if (word === 'sms') {
      if (names.hasNames) pushUnique(intent.smsTargets, names.take());
      continue;
    }
    if (CONJUNCTIONS.has(word)) {
      names.split();
      continue;
    }
    if (STOP.has(word) || MARKS_STOP.has(word) || subjectWords.has(word) || word === 'present' || word === 'mdm') {
      continue;
    }
    names.push(word);
  }
  flushLeading();
  if (names.hasNames) intent.unparsed.push(...names.take());
}

const COMPLETION_RE =
  /\b(?:complete|completed|poora|pura|khatam|finish|finished|poorti)(?:\s+(?:kiya hai|kiya|kar diya|kar liya|ho gaya hai|ho gaya|hua|chesanu|chesamu|ayyindi|ayipoyindi|cheyyadam ayyindi))?(?![a-z])/i;
const STARTED_RE = /\b(?:start|started|shuru|prarambh)(?:\s+(?:kiya hai|kiya|chesanu|ayyindi))?(?![a-z])/i;
const TAUGHT_RE =
  /\b(?:padhaya hai|padhaya|sikhaya hai|sikhaya|taught|covered|cheppanu|cheppamu|bodhinchanu|karaya|karwaya)(?![a-z])/i;
const LEAD_FILLER_RE =
  /^(?:(?:daily\s+diary|diary|topic|aaj|today|maine|humne|nenu|memu|lo|mein|me|ka|ki|ke|entry|note|likho|covered|taught)\b[\s:,-]*)+/i;

/** Words before "taught" / "completed" that are not a topic: "I", "we have", "aaj maine". */
const HEAD_FILLER_RE = /\b(?:i|we|maine|humne|hamne|nenu|memu|today|aaj|have|has|had|just|class|students?|bacchon|ko|the|was|were|is|and|then)\b/gi;

function tidy(text: string): string {
  const t = text
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.\-–—]+|[\s,;:.\-–—]+$/g, '')
    .trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

// "35 students present" / "present 35", either way round. Built once: every part of them is a
// constant, and the number pattern alone is a couple of hundred alternatives long.
const DIARY_NUM = `(\\d{1,3}|${NUMBER_WORD_PATTERN})`;
const DIARY_PRESENT = '(?:present|upasthit|haazir|hazir|vacharu)';
const DIARY_COUNT_NOUN = '(?:students?|bacche|bachche|pillalu|mandi|log)';
const PRESENT_BEFORE_RE = new RegExp(
  `\\b${DIARY_NUM}\\s*${DIARY_COUNT_NOUN}?\\s*${DIARY_PRESENT}\\b(?:\\s+(?:hain|the|thi|unnaru))?`,
  'i',
);
const PRESENT_AFTER_RE = new RegExp(`\\b${DIARY_PRESENT}\\s*(?:count\\s*)?${DIARY_NUM}\\b`, 'i');

/**
 * Daily-diary commands keep the teacher's own words, so this works on the
 * original (case-preserved) transcript instead of canonical tokens.
 */
function parseDiary(original: string): DiaryIntent {
  let text = extractClass(original).rest;
  const period = extractPeriod(text);
  // "fractions in period 3" / "period 2 mein": the little word that hung on the period goes with it.
  text = period.rest.replace(/\b(?:in|during|for|mein|me|lo)\s+,/gi, ' ,').replace(/,\s+(?:mein|me|lo|ka|ke|ki)\b/gi, ', ');

  let presentCount: number | null = null;
  const m = PRESENT_BEFORE_RE.exec(text) ?? PRESENT_AFTER_RE.exec(text);
  if (m) {
    presentCount = wordToNumber(m[1]);
    text = `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}`;
  }

  const segments = text
    .split(/[,;:\n|]+|\.(?=\s|$)/)
    .map((s) => s.replace(LEAD_FILLER_RE, '').trim())
    .filter((s) => s.replace(/[^a-z0-9]/gi, '').length > 0);

  let topic = '';
  const noteParts: string[] = [];
  if (segments.length > 0) {
    let first = segments[0];
    let suffix = '';
    const done = COMPLETION_RE.exec(first);
    const started = done ? null : STARTED_RE.exec(first);
    const taught = done || started ? null : TAUGHT_RE.exec(first);
    const hit = done ?? started ?? taught;
    if (hit) {
      const tail = first.slice(hit.index + hit[0].length);
      const head = first.slice(0, hit.index);
      const hasWords = (s: string): boolean => s.replace(HEAD_FILLER_RE, ' ').replace(/[^a-z0-9]/gi, '').length > 0;
      if (!hasWords(head) && hasWords(tail)) {
        // English word order puts the topic after the verb: "I taught fractions", "Completed
        // chapter 4". The topic used to be lost here and "I" was written instead (SF-44).
        first = tail.replace(LEAD_FILLER_RE, '');
      } else {
        if (tail.replace(/[^a-z0-9]/gi, '').length > 0) noteParts.push(tail);
        first = head;
      }
      suffix = done ? ' - completed' : started ? ' - started' : '';
    }
    topic = tidy(first.replace(/\s+(?:today|aaj|ivala|ivvala|eeroju)\s*$/i, ''));
    if (topic && suffix) topic += suffix;
    noteParts.push(...segments.slice(1));
  }

  return {
    period: period.value,
    topic,
    notes: noteParts.map(tidy).filter(Boolean).join('; '),
    presentCount,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Words to keep as words when canonicalising an add-student command: a new student's
 * name is not in the roster yet, so "Ravi Das" must not become "Ravi 10". Number words
 * straight after "roll" / "number" / "no" still turn into digits.
 */
function addCommandNameTokens(transcript: string, nameTokens: ReadonlySet<string>): Set<string> {
  const keep = new Set(nameTokens);
  const words = transcript.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (prev !== 'roll' && prev !== 'number' && prev !== 'no') keep.add(w);
  });
  return keep;
}

function titleCaseWord(w: string): string {
  return w.length > 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : '';
}

function titleCaseText(s: string): string {
  return s.split(/\s+/).map(titleCaseWord).join(' ');
}

function extractAddStudent(segment: string): StudentAddIntent | null {
  let text = segment;

  // Extract phone (10 digits starting with 6-9, allowing internal spaces)
  let phone: string | undefined = undefined;
  const phoneMatch = /(?:(?:\+?91|0)\s*)?([6-9](?:\s*\d){9})\b/.exec(text);
  if (phoneMatch) {
    phone = phoneMatch[1].replace(/\s+/g, '');
    text = text.replace(phoneMatch[0], ' ');
  }

  // Extract roll
  let roll: string | undefined = undefined;
  const rollMatch = /\b(?:roll|roll\s*no|roll\s*number)\s*(\d{1,4})\b/i.exec(text);
  if (rollMatch) {
    roll = rollMatch[1];
    text = text.replace(rollMatch[0], ' ');
  }

  // Strip add triggers and filler words
  const clean = text
    .replace(
      /\b(add|insert|naya|kotha|new|student|vidyarthi|baccha|bacha|pilladu|bacche|karo|kijiye|cheyyi|cheyandi|chey|kar|do|kardo|ek|please|ko|ka|ki|ke|haazir|aaya|nam|naam|name|phone|mobile|cell|contact|number|no|parents?|parent)\b/gi,
      ' ',
    )
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  if (!clean && !roll) return null;
  return {
    name: titleCaseText(clean || (roll ? `Student ${roll}` : 'New Student')),
    roll,
    phone,
  };
}

function extractUpdateStudent(segment: string): StudentUpdateIntent | null {
  let text = segment;

  // Extract phone (10 digits starting with 6-9, allowing internal spaces)
  let phone: string | undefined = undefined;
  const phoneMatch = /(?:(?:\+?91|0)\s*)?([6-9](?:\s*\d){9})\b/.exec(text);
  if (phoneMatch) {
    phone = phoneMatch[1].replace(/\s+/g, '');
    text = text.replace(phoneMatch[0], ' ');
  }

  // Extract roll
  let roll: string | undefined = undefined;
  const rollMatch = /\b(?:roll|roll\s*no|roll\s*number)\s*(\d{1,4})\b/i.exec(text);
  if (rollMatch) {
    roll = rollMatch[1];
    text = text.replace(rollMatch[0], ' ');
  }

  // Strip phone / update keywords and filler words
  const clean = text
    .replace(
      /\b(phone|mobile|cell|contact|number|no|parents?|parent|father|mother|ka|ki|ke|ko|se|update|change|set|badlo|karo|kijiye|cheyyi|cheyandi|hai|tha|the|student|students|please)\b/gi,
      ' ',
    )
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  const name = clean ? titleCaseText(clean) : undefined;
  if (!phone && !roll && !name) return null;
  return {
    name,
    roll,
    phone,
  };
}

function extractRemoveStudent(segment: string, rosterNames: string[]): StudentRemoveIntent | null {
  let text = segment;

  // Extract roll
  let roll: string | undefined = undefined;
  const rollMatch = /\b(?:roll|roll\s*no|roll\s*number)\s*(\d{1,4})\b/i.exec(text);
  if (rollMatch) {
    roll = rollMatch[1];
    text = text.replace(rollMatch[0], ' ');
  }

  // Check if a known roster name is explicitly inside the text
  let matchedName: string | undefined = undefined;
  for (const rn of rosterNames) {
    const re = new RegExp(`\\b${escapeRegExp(rn)}\\b`, 'i');
    if (re.test(text)) {
      matchedName = rn;
      text = text.replace(re, ' ');
      break;
    }
  }

  if (!matchedName) {
    // Strip remove triggers and filler words
    const clean = text
      .replace(
        /\b(remove|delete|hatao|nikaalo|nikalo|theeseyyi|tiseyyi|theeyandi|drop|student|students|vidyarthi|baccha|bacha|pilladu|bacche|karo|kijiye|cheyyi|cheyandi|chey|kar|do|kardo|ko|se|ni|nu|unko|isko|please|from|class)\b/gi,
        ' ',
      )
      .replace(/[^a-zA-Z\s]/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
    if (clean) matchedName = titleCaseText(clean);
  }

  if (!matchedName && !roll) return null;
  return {
    name: matchedName,
    roll,
  };
}

const REMOVE_VERB_RE = /\b(?:remove|delete|hatao|hata do|hatado|nikaalo|nikalo|theeseyyi|tiseyyi|theeyandi)\b/i;

const CORRECTION_CUE = '(?:sorry|oops|no|nahi|nahin|kaadu|kadu|i mean|i meant|actually|correction|wait|galti se|matlab)';
/** Digits only: number words such as "do" are too ambiguous next to a correction cue. */
const NUM = '(\\d+(?:\\.\\d+)?)';
/** "... 18 — sorry, 16": a number, a correction cue, then the number the teacher really meant, at the end. */
const SELF_CORRECTION_RE = new RegExp(
  `\\b${NUM}((?:\\s+(?:in|for|mein|me|lo|ko|ki)\\s+[a-z0-9 ]{1,24})?)\\s*[-–—,.;:]*\\s*\\b${CORRECTION_CUE}\\b[\\s,:-]*(?:make\\s+(?:that|it)\\s+|its\\s+|it\\s+is\\s+|not\\s+${NUM}\\s*[,;]?\\s*)?${NUM}\\s*[.!]*\\s*$`,
  'i',
);

/**
 * A teacher who corrects themselves mid-sentence means the last value: "Give Ravi 18 in Maths
 * UT2 — sorry, 16" is 16. Only the plain "number … cue … number" shape is rewritten.
 */
export function applySelfCorrection(transcript: string): string {
  const m = SELF_CORRECTION_RE.exec(transcript);
  if (!m) return transcript;
  const corrected = m[4] ?? '';
  return `${transcript.slice(0, m.index)}${corrected}${m[2] ?? ''}`.trim();
}

/** Parses one spoken command into a structured intent. Pure and synchronous. */
export function parseLocal(rawTranscript: string, ctx: ParserContext = EMPTY_CONTEXT): ParsedIntent {
  // Hindi / Telugu script is read through its Roman spelling (SF-26); the language is taken from the original.
  const transcript = applySelfCorrection(romanize(rawTranscript));
  const intent = emptyIntent(detectLanguage(rawTranscript));
  intent.day = detectSpokenDay(transcript);
  let text = canonicalize(transcript, ctx.nameTokens);

  const cls = extractClass(text);
  intent.classLabel = cls.value;
  text = cls.rest;

  const isStudentAdd =
    (/\b(?:add|insert|naya|kotha)\b/i.test(text) && /\b(?:student|vidyarthi|baccha|bacha|pilladu)\b/i.test(text)) ||
    /\badd\s+student\b/i.test(transcript);

  // Removing a student needs the student as the object: "remove Ravi Kumar from the class",
  // "Ravi Kumar ko register se hatao". "Delete Ravi's maths mark" or "remove Ravi's absent" is
  // about a mark or a status, never about taking the child off the roll.
  let removeVerb = REMOVE_VERB_RE.test(text);
  // "Remove Ravi's absent (mark)" / "Ravi ka absent hatao" takes an absence back: that is "Ravi
  // present", and the planner still asks before it overwrites an absence that was already saved.
  if (removeVerb && /\babsent\b/.test(text) && !/\b(?:marks?\s+(?:in|for|of)|ank|score|scores|phone|mobile|mdm|diary|sms|maths?|science|english|hindi|telugu|social|evs)\b/i.test(text)) {
    text = text.replace(new RegExp(REMOVE_VERB_RE.source, 'gi'), ' ').replace(/\babsent(?:\s+(?:mark|marking|entry|status))?\b/, 'present');
    removeVerb = false;
  }
  const otherObject = /\b(?:marks?|ank|score|scores|absent|present|attendance|hajri|phone|mobile|number|mdm|diary|sms)\b/i.test(text);
  const studentObject =
    /\b(?:student|vidyarthi|baccha|bacha|pilladu|roll)\b/i.test(text) ||
    /\b(?:register|class|list|roster|kaksha)\s+(?:se|nunchi|nundi|lo\s+nunchi)\b|\bfrom\s+(?:the\s+)?(?:register|class|list|roster)\b/i.test(text);
  const namesRosterStudent = ctx.rosterNames.some((rn) => new RegExp(`\\b${escapeRegExp(rn)}\\b`, 'i').test(text));
  const isStudentRemove = removeVerb && !otherObject && (studentObject || namesRosterStudent);

  if (isStudentAdd) {
    text = extractClass(canonicalize(transcript, addCommandNameTokens(transcript, ctx.nameTokens))).rest;
    const segments = text.split(/\b(?:and|aur|mariyu)\s+(?=(?:add|insert|naya|kotha|student))/i);
    const added: StudentAddIntent[] = [];
    for (const seg of segments) {
      const res = extractAddStudent(seg);
      if (res) added.push(res);
    }
    if (added.length > 0) {
      intent.addStudents = added;
      return intent;
    }
  }

  if (isStudentRemove) {
    const segments = text.split(/\b(?:and|aur|mariyu)\s+(?=(?:remove|delete|hatao|nikaalo|student|roll))/i);
    const removed: StudentRemoveIntent[] = [];
    for (const seg of segments) {
      const res = extractRemoveStudent(seg, ctx.rosterNames);
      if (res) removed.push(res);
    }
    if (removed.length > 0) {
      intent.removeStudents = removed;
      return intent;
    }
  }

  const hasPhone = /(?:(?:\+?91|0)\s*)?([6-9](?:\s*\d){9})\b/.test(text);
  const isStudentUpdate =
    hasPhone &&
    !isStudentAdd &&
    /\b(?:phone|mobile|cell|contact|parents?|number|update|change|badlo|set)\b/i.test(text);

  if (isStudentUpdate) {
    const res = extractUpdateStudent(text);
    if (res && (res.name || res.roll)) {
      intent.updateStudents = [res];
      return intent;
    }
  }

  const period = extractPeriod(text);
  const test = extractTest(period.rest);
  const subject = detectSubject(test.rest, ctx.subjectHints);

  const marksMode = MARKS_TRIGGER.test(test.rest) || (subject !== null && test.value !== null);
  const diaryMode = !marksMode && (period.value !== null || DIARY_TRIGGER.test(text));

  if (marksMode) {
    intent.marks = { subject: subject?.label ?? null, test: test.value, entries: [] };
    parseMarks(tokenize(test.rest), intent, ctx, subject?.words ?? new Set());
    return intent;
  }
  if (diaryMode) {
    intent.diary = parseDiary(transcript);
    return intent;
  }
  parseAdmin(tokenize(test.rest), intent, ctx);
  return intent;
}
