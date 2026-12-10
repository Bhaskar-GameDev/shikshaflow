/**
 * Name matching for a noisy classroom: Levenshtein distance over both the raw
 * spelling and a light Indian-English phonetic key, so "Seeta" finds "Sita Devi"
 * and "Laxmi" finds "Lakshmi Priya".
 */

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[b.length];
}

export function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Keys already worked out. Matching one command against a 60-name roster asks for the same handful
 * of names hundreds of times over, and the answer for a given spelling never changes.
 */
const phoneticKeys = new Map<string, string>();

/** Collapses the spelling variations that speech-to-text produces for Indian names. */
export function phoneticKey(s: string): string {
  const known = phoneticKeys.get(s);
  if (known !== undefined) return known;
  const key = normName(s)
    .replace(/x/g, 'ks')
    .replace(/ph/g, 'f')
    .replace(/([bdgjkt])h/g, '$1')
    .replace(/sh/g, 's')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/ee|ii|ea|ie/g, 'i')
    .replace(/oo|uu|ou/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/y\b/g, 'i')
    .replace(/([a-z])\1+/g, '$1');
  // A classroom's worth of names and one spoken sentence; the cap is only so a long session on one
  // phone cannot grow this without bound.
  if (phoneticKeys.size >= 4096) phoneticKeys.clear();
  phoneticKeys.set(s, key);
  return key;
}

function ratio(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  return 1 - levenshtein(a, b) / longest;
}

/** 0..1 similarity, the better of raw spelling and phonetic spelling. */
export function similarity(a: string, b: string): number {
  const x = normName(a);
  const y = normName(b);
  if (x === y) return 1;
  return Math.max(ratio(x, y), ratio(phoneticKey(x), phoneticKey(y)));
}

/** How well a spoken name (one or more words) matches one full roster name. */
export function scoreName(spoken: string, full: string): number {
  const s = normName(spoken);
  const f = normName(full);
  if (!s || !f) return 0;
  if (s === f) return 1;
  const st = s.split(' ');
  const ft = f.split(' ');
  if (st.length === 1) {
    // A single spoken word is usually the first name; surnames count slightly less.
    let best = 0;
    ft.forEach((token, i) => {
      best = Math.max(best, similarity(st[0], token) * (i === 0 ? 1 : 0.97));
    });
    return best;
  }
  // Several words: every spoken word must find a home in the roster name.
  let weakest = 1;
  for (const word of st) {
    let best = 0;
    for (const token of ft) best = Math.max(best, similarity(word, token));
    weakest = Math.min(weakest, best);
  }
  return Math.max(similarity(s, f), weakest * 0.98);
}

export interface RosterEntry {
  rowIndex: number;
  name: string;
  roll: string;
  /** Stable identity across tabs: "ravi kumar#01". */
  key: string;
}

export function rosterKey(name: string, roll: string): string {
  return `${normName(name)}#${roll.trim().toLowerCase()}`;
}

export type NameMatch =
  | { kind: 'resolved'; entry: RosterEntry; score: number; exact: boolean }
  | { kind: 'ambiguous'; reason: 'multiple' | 'suggestion'; candidates: { entry: RosterEntry; score: number }[] }
  | { kind: 'unknown' };

const ACCEPT = 0.72;
const SUGGEST = 0.5;
const TIE_WINDOW = 0.06;

/**
 * Resolves a spoken name against a roster.
 * - one clear winner            -> resolved
 * - several equally good names  -> ambiguous (teacher must pick)
 * - nothing good, some near     -> ambiguous "did you mean" suggestions
 * - nothing at all              -> unknown
 */
export function matchName(spoken: string, roster: RosterEntry[]): NameMatch {
  const scored = roster
    .map((entry) => ({ entry, score: scoreName(spoken, entry.name) }))
    .sort((a, b) => b.score - a.score || a.entry.rowIndex - b.entry.rowIndex);
  const accepted = scored.filter((c) => c.score >= ACCEPT);
  if (accepted.length === 0) {
    const near = scored.filter((c) => c.score >= SUGGEST).slice(0, 3);
    return near.length > 0 ? { kind: 'ambiguous', reason: 'suggestion', candidates: near } : { kind: 'unknown' };
  }
  const top = accepted[0];
  const tied = accepted.filter((c) => top.score - c.score <= TIE_WINDOW);
  if (tied.length > 1) return { kind: 'ambiguous', reason: 'multiple', candidates: tied };
  const spokenTokens = normName(spoken).split(' ');
  const rosterTokens = normName(top.entry.name).split(' ');
  const exact = spokenTokens.every((t) => rosterTokens.includes(t));
  return { kind: 'resolved', entry: top.entry, score: top.score, exact };
}

function bestScore(candidate: string, rosterNames: string[]): number {
  let best = 0;
  for (const name of rosterNames) best = Math.max(best, scoreName(candidate, name));
  return best;
}

/**
 * Splits a run of spoken name words into individual names using the roster,
 * so "ravi kumar sita" (no "aur" in between) becomes ["ravi kumar", "sita"].
 * Words that match nobody are kept (merged) so the planner can flag them
 * instead of silently dropping them.
 */
function bestFirstNameScore(word: string, rosterNames: string[]): number {
  let best = 0;
  for (const name of rosterNames) {
    const first = normName(name).split(' ')[0];
    if (first) best = Math.max(best, similarity(word, first));
  }
  return best;
}

export function segmentNames(tokens: string[], rosterNames: string[]): string[] {
  if (tokens.length <= 1) return tokens.length === 1 ? [tokens[0]] : [];
  const names: string[] = [];
  let anyUnknown = false;
  let unknown: string[] = [];
  const flushUnknown = (): void => {
    if (unknown.length > 0) names.push(unknown.join(' '));
    unknown = [];
  };
  let i = 0;
  while (i < tokens.length) {
    let taken = 0;
    // "Ravi Ravi Teja": a word said twice in a row is a name of its own (another Ravi, or a
    // stutter the teacher can skip), never swallowed into the next name.
    const maxLen = tokens[i] === tokens[i + 1] ? 1 : Math.min(3, tokens.length - i);
    for (let len = maxLen; len >= 1; len--) {
      const candidate = tokens.slice(i, i + len).join(' ');
      const threshold = len > 1 ? 0.8 : ACCEPT;
      // Inside a longer run, a single word only stands for a student on its own when it is a
      // first name: "Kumar" in "Kiran Kumar" is a surname, not a second child.
      const fits = len > 1 ? bestScore(candidate, rosterNames) >= threshold : bestFirstNameScore(candidate, rosterNames) >= threshold;
      if (fits) {
        flushUnknown();
        names.push(candidate);
        taken = len;
        break;
      }
    }
    if (taken === 0) {
      unknown.push(tokens[i]);
      anyUnknown = true;
      taken = 1;
    }
    i += taken;
  }
  flushUnknown();
  // If any part of the run matches nobody, the run is one name the register does not have
  // ("Kiran Kumar"): never split it into the students its pieces happen to resemble.
  if (anyUnknown && names.length > 1) return [tokens.join(' ')];
  return names;
}
