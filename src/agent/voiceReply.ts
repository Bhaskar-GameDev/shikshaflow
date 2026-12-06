import { normName, scoreName } from './fuzzy';
import { romanize } from './translit';
import { SKIP, type Plan, type PlanFix } from './types';

/**
 * Hands-free follow-ups. When the staged card is waiting on the teacher, a short
 * spoken reply such as "pehla wala", "Ravi Kumar", "second one" or "skip" answers
 * the open question instead of being parsed as a brand-new command.
 */

const SKIP_RE = /^(?:skip|chhodo|chodo|chhod do|rehne do|vaddu|vadhu|none|koi nahi|neither)(?:\s+(?:karo|kar do|it|this|cheyyi))*$/;

/** Spoken ordinals in English, Hinglish and Tenglish, mapped to a 0-based index. Bare "one" is left out: "the second one". */
const ORDINALS: Array<[RegExp, number]> = [
  [/\b(?:first|pehla|pehli|pehle|pahla|pahli|ek|1|modati|modatidi|okati)\b/, 0],
  [/\b(?:second|doosra|dusra|doosri|dusri|do|two|2|rendava|rendo|rendu)\b/, 1],
  [/\b(?:third|teesra|tisra|teesri|teen|three|3|moodava|mudava|moodu)\b/, 2],
  [/\b(?:fourth|chautha|chauthi|char|four|4|nalugava|nalugu)\b/, 3],
];

/** Filler words a teacher adds around the answer ("haan, Ravi Kumar wala"). */
const FILLER = new Set(['haan', 'han', 'ha', 'ji', 'yes', 'ok', 'okay', 'wala', 'wali', 'vala', 'vali', 'one', 'the', 'student', 'bachcha', 'abbayi', 'ammayi', 'please', 'garu']);

function clean(text: string): string {
  return normName(text)
    .split(' ')
    .filter((w) => w && !FILLER.has(w))
    .join(' ');
}

/** Turns a short spoken reply into the fix for the first open question on the card, or null if it isn't an answer. */
export function resolveSpokenReply(transcript: string, plan: Plan | null): PlanFix | null {
  if (!plan || plan.ambiguities.length === 0) return null;
  const raw = normName(romanize(transcript));
  if (!raw || raw.split(' ').length > 6) return null;
  const open = plan.ambiguities[0];

  if (SKIP_RE.test(raw)) return { type: 'resolveName', key: open.key, choice: SKIP };

  // A name beats an ordinal: "Ravi Teja" must not read "Teja" as anything else.
  const spoken = clean(raw);
  if (spoken) {
    const scored = open.candidates
      .map((c) => ({ key: c.key, score: scoreName(spoken, c.label.replace(/\s*\(.*\)$/, '')) }))
      .sort((a, b) => b.score - a.score);
    const [best, next] = scored;
    if (best && best.score >= 0.8 && (!next || best.score - next.score >= 0.12)) {
      return { type: 'resolveName', key: open.key, choice: best.key };
    }
  }

  // "teesra kar do": the helper verb's "do" must not read as "two".
  const ordinalText = raw.replace(/\b(?:kar do|kardo|karo|kijiye|cheyyi|cheyyandi|select|choose)\b/g, ' ');
  for (const [re, index] of ORDINALS) {
    if (re.test(ordinalText) && open.candidates[index]) {
      return { type: 'resolveName', key: open.key, choice: open.candidates[index].key };
    }
  }
  return null;
}
