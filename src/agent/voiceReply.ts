import { normName, scoreName } from './fuzzy';
import { romanize } from './translit';
import { canonicalize } from './normalize';
import { SKIP, type Plan, type PlanFix, type PlanWarning } from './types';

/**
 * Hands-free follow-ups. When the staged card is waiting on the teacher, a short
 * spoken reply such as "pehla wala", "Ravi Kumar", "second one" or "skip" answers
 * the open question instead of being parsed as a brand-new command.
 */

const SKIP_RE = /^(?:skip|chhodo|chodo|chhod do|rehne do|vaddu|vadhu|none|koi nahi|neither)(?:\s+(?:karo|kar do|it|this|cheyyi))*$/;

/** Spoken ordinals in English, Hinglish and Tenglish, mapped to a 0-based index. Bare "one" is left out: "the second one". */
const ORDINALS: Array<[RegExp, number]> = [
  [/^(?:first|pehla|pehli|pehle|pahla|pahli|ek|one|1|modati|modatidi|okati)$/, 0],
  [/^(?:second|doosra|dusra|doosri|dusri|do|two|2|rendava|rendo|rendu)$/, 1],
  [/^(?:third|teesra|tisra|teesri|teen|three|3|moodava|mudava|moodu)$/, 2],
  [/^(?:fourth|chautha|chauthi|char|four|4|nalugava|nalugu)$/, 3],
];

/** Filler words a teacher adds around the answer ("haan, Ravi Kumar wala"). */
const FILLER = new Set(['haan', 'han', 'ha', 'ji', 'yes', 'ok', 'okay', 'wala', 'wali', 'vala', 'vali', 'one', 'the', 'student', 'bachcha', 'abbayi', 'ammayi', 'please', 'garu']);

function clean(text: string): string {
  return normName(text)
    .split(' ')
    .filter((w) => w && !FILLER.has(w))
    .join(' ');
}

/** A numeric correction offered by the planner can be repeated aloud without accepting a warning. */
export function spokenFixes(warning: PlanWarning): { words: string; fix: PlanFix }[] {
  return warning.fixes.flatMap<{ words: string; fix: PlanFix }>(({ fix }) => {
    if (fix.type === 'setMdmCount') return [{ words: `use ${fix.value} meals`, fix }];
    if (fix.type === 'setPresentCount') return [{ words: `use ${fix.value} present`, fix }];
    if (fix.type === 'setDiaryPresent') return [{ words: `use ${fix.value} present in diary`, fix }];
    return [];
  });
}

/** Turns a short spoken reply into the fix for the first open question on the card, or null if it isn't an answer. */
export function resolveSpokenReply(transcript: string, plan: Plan | null): PlanFix | null {
  if (!plan) return null;
  const raw = romanize(transcript).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!raw || raw.split(' ').length > 6) return null;
  if (plan.ambiguities.length === 0) {
    if (!raw.startsWith('use ')) return null;
    const choices = plan.warnings.flatMap(spokenFixes).filter((option) => canonicalize(option.words) === canonicalize(raw));
    return choices.length === 1 ? choices[0].fix : null;
  }
  const open = plan.ambiguities[0];

  if (SKIP_RE.test(raw)) return { type: 'resolveName', key: open.key, choice: SKIP };

  // A name beats an ordinal: "Ravi Teja" must not read "Teja" as anything else.
  const roll = /^roll\s+(?:number\s+)?(\d+)$/.exec(canonicalize(raw));
  if (roll) {
    const candidates = open.candidates.filter((c) => {
      const number = /\((?:roll\s+)?(\d+)\)$/i.exec(c.label)?.[1];
      return number !== undefined && Number(number) === Number(roll[1]);
    });
    return candidates.length === 1 ? { type: 'resolveName', key: open.key, choice: candidates[0].key } : null;
  }
  const spoken = /\d/.test(raw) ? '' : clean(raw);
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
  const ordinalText = raw.replace(/\b(?:kar do|kardo|karo|kijiye|cheyyi|cheyyandi|select|choose|option|number)\b/g, ' ')
    .split(/\s+/).filter((word) => word && (!FILLER.has(word) || raw === 'one')).join(' ');
  for (const [re, index] of ORDINALS) {
    if (re.test(ordinalText) && open.candidates[index]) {
      return { type: 'resolveName', key: open.key, choice: open.candidates[index].key };
    }
  }
  return null;
}
