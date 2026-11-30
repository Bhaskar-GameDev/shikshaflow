/**
 * Text normalisation for Hinglish / Tenglish / English classroom speech:
 * canonical keywords, number words in three languages, and tokenisation.
 */

export const NUMBER_WORDS: Record<string, number> = {
  // English
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
  // Hindi
  ek: 1, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9,
  das: 10, dus: 10, gyarah: 11, gyaarah: 11, barah: 12, baarah: 12, terah: 13, chaudah: 14,
  pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20,
  // Telugu
  okati: 1, rendu: 2, moodu: 3, mudu: 3, naalugu: 4, nalugu: 4, aidu: 5, aaru: 6, edu: 7, yedu: 7,
  enimidi: 8, tommidi: 9, padi: 10, padakondu: 11, pannendu: 12, padamudu: 13, padnalugu: 14,
  padihenu: 15, padaharu: 16, padihedu: 17, paddenimidi: 18, pandommidi: 19, iravai: 20,
};

const TENS = new Set(['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']);

/** Hindi "do" (2) collides with English "do", so it only counts next to a counting word. */
const DO_NEXT = new Set([
  'present', 'absent', 'students', 'student', 'bacche', 'bachche', 'log', 'marks', 'mdm', 'period', 'number',
]);
const DO_PREV = new Set(['mdm', 'period', 'present', 'absent', 'test', 'ut']);

export const NUMBER_WORD_PATTERN = Object.keys(NUMBER_WORDS)
  .sort((a, b) => b.length - a.length)
  .join('|');

export function wordToNumber(word: string): number | null {
  const w = word.toLowerCase();
  if (/^\d+(\.\d+)?$/.test(w)) return Number(w);
  return w in NUMBER_WORDS ? NUMBER_WORDS[w] : null;
}

function phraseRegex(phrases: string[]): RegExp {
  const body = phrases
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
    .join('|');
  return new RegExp(`\\b(?:${body})\\b`, 'g');
}

const ABSENT_RE = phraseRegex([
  'nahi aaya', 'nahi aayi', 'nahi aaye', 'nahi aye', 'nahin aaya', 'nahin aayi', 'nahin aaye',
  'nahi aaya hai', 'nahi aayi hai', 'nahi aaye hain', 'ra ledu', 'raledu', 'raaledu', 'raaleedu',
  'gair haazir', 'gair hazir', 'gairhaazir', 'gairhazir', 'anupasthit', 'not present', 'did not come',
  'not come', 'on leave', 'chutti par', 'chhutti par', 'chutti pe', 'absentu',
  'didnt come', 'didnt come in', 'did not come in', 'hasnt come', 'has not come', 'havent come', 'have not come',
  'didnt turn up', 'did not turn up', 'is not here', 'isnt here', 'not here', 'not in class', 'not in school',
  'nahi hai', 'nahin hai', 'nahi aa paya', 'nahi aa payi', 'ledu', 'raaledhu', 'raledhu', 'raledu ivala',
]);
const PRESENT_RE = phraseRegex(['upasthit', 'haazir', 'hazir', 'vacharu', 'vachadu', 'vachindi', 'presentu']);
const MDM_RE = phraseRegex([
  'mid day meal', 'midday meal', 'mid-day meal', 'mid day meals', 'm d m', 'madhyan bhojan',
  'madhyahna bhojanam', 'mdm count', 'meal count',
]);
const SMS_RE = phraseRegex(['text message', 'message', 'messages', 'msg', 'sandesh', 'sandesham', 's m s']);

/**
 * Lowercases, maps regional phrases to canonical keywords (absent / present /
 * mdm / sms) and turns number words into digits. Words that are also student
 * names ("Das" is both ten and a surname) are left alone.
 */
export function canonicalize(raw: string, nameTokens: ReadonlySet<string> = new Set()): string {
  const text = raw
    .toLowerCase()
    .replace(/[‘’`']s\b/g, '')
    .replace(/[‘’`']/g, '')
    .replace(/[“”"]/g, ' ')
    // Negation that flips the meaning: "present, not absent" is present; "not absent" alone is present.
    .replace(/\b(present|here)\b[\s,;.-]*\bnot\s+absent\b/g, 'present')
    .replace(/\babsent\b[\s,;.-]*\bnot\s+present\b/g, 'absent')
    .replace(/\b(?:is|was|are|were)?\s*not\s+absent\b/g, ' present')
    .replace(ABSENT_RE, 'absent')
    .replace(PRESENT_RE, 'present')
    .replace(MDM_RE, 'mdm')
    .replace(SMS_RE, 'sms')
    .replace(/\bout\s+of\b/g, '/');

  const parts = text.split(/([a-z]+)/);
  const isWord = (s: string | undefined): s is string => !!s && /^[a-z]+$/.test(s);
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    if (!isWord(w) || nameTokens.has(w)) continue;
    if (w === 'do') {
      const prev = parts[i - 2];
      const next = parts[i + 2];
      if ((isWord(next) && DO_NEXT.has(next)) || (isWord(prev) && DO_PREV.has(prev))) parts[i] = '2';
      continue;
    }
    if (!(w in NUMBER_WORDS)) continue;
    let value = NUMBER_WORDS[w];
    const gap = parts[i + 1];
    const next = parts[i + 2];
    if (TENS.has(w) && isWord(next) && /^[\s-]*$/.test(gap ?? '') && next in NUMBER_WORDS && NUMBER_WORDS[next] < 10) {
      value += NUMBER_WORDS[next];
      parts[i + 1] = '';
      parts[i + 2] = '';
    }
    parts[i] = String(value);
  }
  return parts.join('');
}

export type Token =
  | { type: 'word'; value: string }
  | { type: 'num'; value: number; outOf: number | null }
  | { type: 'sep' };

const TOKEN_RE = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)|([a-z]+)|([,;:|.\n&])/g;

export function tokenize(canonical: string): Token[] {
  const tokens: Token[] = [];
  for (const m of canonical.matchAll(TOKEN_RE)) {
    if (m[1] !== undefined) tokens.push({ type: 'num', value: Number(m[1]), outOf: Number(m[2]) });
    else if (m[3] !== undefined) tokens.push({ type: 'num', value: Number(m[3]), outOf: null });
    else if (m[4] !== undefined) tokens.push({ type: 'word', value: m[4] });
    else tokens.push({ type: 'sep' });
  }
  return tokens;
}

const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8,
  pehla: 1, pehle: 1, pahla: 1, doosra: 2, dusra: 2, teesra: 3, tisra: 3, chautha: 4,
  paanchva: 5, panchva: 5, chhatha: 6, saatva: 7, aathva: 8,
  modati: 1, rendava: 2, moodava: 3, mudava: 3, nalugava: 4, aidava: 5, aarava: 6, edava: 7, enimidava: 8,
};
const ORDINAL_PATTERN = Object.keys(ORDINALS).join('|');

export interface Extraction<T> {
  value: T | null;
  rest: string;
}

/** Pulls "Class 6A" / "6A lo" / "kaksha 6" out of the text (any case). */
export function extractClass(text: string): Extraction<string> {
  const patterns = [
    /\b(?:class|kaksha|taragati|standard|std)\s*[-:]?\s*(\d{1,2})(?:\s*-?\s*([a-h])\b)?/i,
    /\b(\d{1,2})\s?([a-h])\b(?=\s*(?:class|lo|mein|me|ka|ki|ke|section|[:,]|$))/i,
    /\b(\d{1,2})([a-h])\b/i,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) {
      const label = `${m[1]}${(m[2] ?? '').toUpperCase()}`;
      return { value: label, rest: `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}` };
    }
  }
  return { value: null, rest: text };
}

/** Pulls "Period 3" / "3rd period" / "teesra period" out of the text (any case). */
export function extractPeriod(text: string): Extraction<number> {
  const after = new RegExp(`\\bperiod\\s*(?:number|no\\.?)?\\s*(\\d{1,2}|${NUMBER_WORD_PATTERN})\\b`, 'i');
  const before = new RegExp(`\\b(?:(\\d)(?:st|nd|rd|th)?|(${ORDINAL_PATTERN}))\\s+period\\b`, 'i');
  const a = after.exec(text);
  if (a) {
    const n = wordToNumber(a[1]);
    if (n !== null && n >= 1 && n <= 12) {
      return { value: n, rest: `${text.slice(0, a.index)} , ${text.slice(a.index + a[0].length)}` };
    }
  }
  const b = before.exec(text);
  if (b) {
    const n = b[1] !== undefined ? Number(b[1]) : ORDINALS[b[2].toLowerCase()];
    return { value: n, rest: `${text.slice(0, b.index)} , ${text.slice(b.index + b[0].length)}` };
  }
  return { value: null, rest: text };
}

/** Pulls "Unit Test 2" / "UT2" / "FA1" / "SA 2" out of canonical text. */
export function extractTest(text: string): Extraction<string> {
  const patterns: [RegExp, (m: RegExpExecArray) => string][] = [
    [/\bunit\s*test\s*-?\s*(\d)\b/i, (m) => `UT${m[1]}`],
    [/\but\s*-?\s*(\d)\b/i, (m) => `UT${m[1]}`],
    [/\b(fa|sa)\s*-?\s*(\d)\b/i, (m) => `${m[1].toUpperCase()}${m[2]}`],
  ];
  for (const [re, build] of patterns) {
    const m = re.exec(text);
    if (m) return { value: build(m), rest: `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}` };
  }
  return { value: null, rest: text };
}
