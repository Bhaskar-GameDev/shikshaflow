import { similarity } from '../agent/fuzzy';

/**
 * Early-grade oral reading check: the child reads a short passage aloud, the speech is
 * transcribed by the browser's speech recognition, and each passage word is scored against what was heard.
 */

export interface Passage {
  id: string;
  level: 1 | 2 | 3;
  title: string;
  text: string;
}

export const PASSAGES: Passage[] = [
  { id: 'l1-cat', level: 1, title: 'The cat', text: 'The cat is on the mat. The cat is red. I like the cat.' },
  { id: 'l1-sun', level: 1, title: 'The sun', text: 'I see the sun. The sun is hot. We go to school.' },
  {
    id: 'l2-farm',
    level: 2,
    title: 'Ravi goes to the farm',
    text: 'Ravi goes to the farm with his father. They see a big cow and two goats. Ravi gives the cow some green grass.',
  },
  {
    id: 'l2-rain',
    level: 2,
    title: 'The rain',
    text: 'Dark clouds came in the sky. Then the rain started to fall. The children ran inside and sat near the window.',
  },
  {
    id: 'l3-river',
    level: 3,
    title: 'The river',
    text: 'Every morning, Sita walks along the river to reach her school. She watches the fishermen pull their nets and counts the boats. One day she saw a small turtle resting on a warm stone.',
  },
];

export type WordStatus = 'correct' | 'close' | 'missed';

export interface ReadingResult {
  statuses: WordStatus[];
  wordsCorrect: number;
  /** 0..1; a "close" word counts half. */
  accuracy: number;
  /** Words read correctly (or nearly) per minute. */
  wpm: number;
}

export interface ReadingCheck extends ReadingResult {
  id: string;
  student: string;
  passageId: string;
  level: number;
  /** ISO timestamp. */
  at: string;
}

export const passageWords = (text: string): string[] => text.split(/\s+/).filter(Boolean);
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** Speech engines write "2" where the passage says "two" (SF-27): compare numbers as words. */
function numberWord(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ONES[n % 10] : '');
  return String(n);
}
const norm = (w: string): string => {
  const s = w.toLowerCase().replace(/[^a-z0-9]/g, '');
  return /^\d{1,2}$/.test(s) ? numberWord(Number(s)) : s;
};

/** Similarity of one heard word to one passage word, 0..1. */
function wordScore(target: string, heard: string): number {
  const a = norm(target);
  const b = norm(heard);
  if (!a || !b) return 0;
  if (a === b) return 1;
  return similarity(a, b);
}

/**
 * Aligns the heard words to the passage (edit-distance alignment, so a skipped or
 * extra word doesn't shift every later word) and scores each passage word.
 */
export function alignReading(passage: string, heard: string): WordStatus[] {
  const target = passageWords(passage);
  const spoken = heard.split(/\s+/).map(norm).filter(Boolean);
  const n = target.length;
  const m = spoken.length;
  // cost[i][j]: best cost aligning target[0..i) with spoken[0..j)
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) cost[i][0] = i;
  for (let j = 1; j <= m; j++) cost[0][j] = j * 0.6; // extra words are cheap: kids repeat and self-correct
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = cost[i - 1][j - 1] + (1 - wordScore(target[i - 1], spoken[j - 1])) * 1.4;
      cost[i][j] = Math.min(sub, cost[i - 1][j] + 1, cost[i][j - 1] + 0.6);
    }
  }
  const statuses: WordStatus[] = new Array<WordStatus>(n).fill('missed');
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const score = wordScore(target[i - 1], spoken[j - 1]);
    if (Math.abs(cost[i][j] - (cost[i - 1][j - 1] + (1 - score) * 1.4)) < 1e-9) {
      statuses[i - 1] = score >= 0.85 ? 'correct' : score >= 0.55 ? 'close' : 'missed';
      i--;
      j--;
    } else if (Math.abs(cost[i][j] - (cost[i - 1][j] + 1)) < 1e-9) {
      i--;
    } else {
      j--;
    }
  }
  return statuses;
}

export function scoreReading(passage: string, heard: string, durationMs: number): ReadingResult {
  const statuses = alignReading(passage, heard);
  const correct = statuses.filter((s) => s === 'correct').length;
  const close = statuses.filter((s) => s === 'close').length;
  const accuracy = statuses.length > 0 ? (correct + close * 0.5) / statuses.length : 0;
  const minutes = Math.max(durationMs, 1000) / 60000;
  return { statuses, wordsCorrect: correct, accuracy, wpm: Math.round((correct + close) / minutes) };
}

/** Live highlighting while the child reads: words up to the last one heard are scored, the rest are pending. */
export function liveStatuses(passage: string, partial: string): (WordStatus | 'pending')[] {
  const statuses = alignReading(passage, partial);
  let last = -1;
  statuses.forEach((st, i) => {
    if (st !== 'missed') last = i;
  });
  return statuses.map((st, i) => (i > last ? 'pending' : st));
}

/** A believable demo reading of a passage: one skipped word and one mispronounced word. */
export function demoReadingOf(passage: string): string {
  const words = passageWords(passage).map((w) => w.replace(/[^A-Za-z']/g, ''));
  const skip = Math.min(words.length - 1, 6);
  const garble = Math.min(words.length - 1, Math.floor(words.length * 0.7));
  return words
    .map((w, i) => (i === skip ? '' : i === garble && w.length > 3 ? w.slice(0, -2) : w))
    .filter(Boolean)
    .join(' ');
}
