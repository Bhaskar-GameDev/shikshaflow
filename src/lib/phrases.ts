import type { Plan } from '../agent';
import { spokenFixes } from '../agent/voiceReply';
import type { Lang } from '../types';

/**
 * What the app says out loud, in the teacher's own language. Student names stay in
 * Latin script (as in the register) so every voice pronounces them the same way.
 * Every phrase has an English twin, spoken when the device has no Hindi/Telugu voice.
 */

type Key = 'resolveFirst' | 'saved' | 'savedOffline' | 'undone' | 'noisy' | 'notUnderstood' | 'upToDate';

const PHRASES: Record<Key, Record<Lang, string>> = {
  resolveFirst: {
    en: 'Please resolve the highlighted items first.',
    hi: 'पहले हाइलाइट किए गए सवाल का जवाब दीजिए।',
    te: 'ముందు హైలైట్ చేసిన ప్రశ్నకు జవాబు ఇవ్వండి.',
  },
  saved: { en: 'Saved. Register updated.', hi: 'सेव हो गया। रजिस्टर अपडेट हो गया।', te: 'సేవ్ అయింది. రిజిస్టర్ అప్‌డేట్ అయింది.' },
  savedOffline: {
    en: 'Saved on this phone.',
    hi: 'इस फ़ोन पर सेव हो गया।',
    te: 'ఈ ఫోన్‌లో సేవ్ అయింది.',
  },
  undone: { en: 'Last change undone.', hi: 'पिछला बदलाव वापस ले लिया।', te: 'చివరి మార్పు వెనక్కి తీసుకున్నాను.' },
  noisy: {
    en: 'Too noisy. Hold the phone closer and please repeat.',
    hi: 'बहुत शोर है। फ़ोन पास रखिए, आवाज़ साफ़ नहीं है, फिर से बोलिए।',
    te: 'చాలా శబ్దం ఉంది. ఫోన్ దగ్గరగా పట్టుకుని మళ్ళీ చెప్పండి.',
  },
  notUnderstood: {
    en: 'Sorry, I did not understand. Please repeat.',
    hi: 'माफ़ कीजिए, समझ नहीं आया। फिर से बोलिए।',
    te: 'క్షమించండి, అర్థం కాలేదు. మళ్ళీ చెప్పండి.',
  },
  upToDate: { en: 'The register is already up to date.', hi: 'रजिस्टर पहले से अपडेट है।', te: 'రిజిస్టర్ ఇప్పటికే అప్‌డేట్‌గా ఉంది.' },
};

export interface Spoken {
  text: string;
  lang: Lang;
  /** English version for devices without a voice for `lang`. */
  fallback: string;
}

export function phrase(key: Key, lang: Lang): Spoken {
  return { text: PHRASES[key][lang], lang, fallback: PHRASES[key].en };
}

const listOr = (names: string[], lang: Lang): string => names.join(lang === 'hi' ? ' या ' : lang === 'te' ? ' లేదా ' : ' or ');
const strip = (label: string): string => label.replace(/\s*\(.*\)$/, '');

/** The read-back after staging a command, in the teacher's language. */
export function spokenPlan(plan: Plan, lang: Lang): Spoken {
  const warning = plan.warnings.find((w) => w.blocking) ?? plan.warnings.find((w) => spokenFixes(w).length > 0);
  const fix = warning && !plan.ambiguities.length ? spokenFixes(warning)[0] : undefined;
  const correction = fix && warning ? `${warning.title}. Say “${fix.words}” to correct the preview.` : '';
  const { stats } = plan;
  const daily = [
    stats.attendance ? `${stats.present} present, ${stats.absent} absent${stats.absentNames.length ? ', including ' + stats.absentNames.slice(0, 4).join(', ') : ''}.` : '',
    stats.mdm !== null ? `${stats.mdm} meals.` : '',
  ].filter(Boolean).join(' ');
  const en = correction || [!plan.blockers ? daily : '', plan.spokenSummary].filter(Boolean).join(' ');
  if (lang === 'en' || correction) return { text: en, lang: 'en', fallback: en };
  const hi = lang === 'hi';
  const a = plan.ambiguities[0];
  if (a) {
    const names = listOr(a.candidates.map((c) => strip(c.label)), lang);
    const text =
      a.reason === 'multiple'
        ? hi
          ? `कौन सा ${a.spoken}? ${names}?`
          : `ఏ ${a.spoken}? ${names}?`
        : hi
          ? `${a.spoken} नहीं मिला। क्या आपका मतलब ${names} है?`
          : `${a.spoken} దొరకలేదు. మీ ఉద్దేశం ${names} నా?`;
    return { text, lang, fallback: en };
  }
  const blocking = plan.warnings.find((w) => w.blocking);
  if (blocking) {
    return { text: hi ? 'एक नंबर ठीक नहीं है, कृपया कार्ड देखिए।' : 'ఒక నంబర్ సరిగా లేదు, దయచేసి కార్డ్ చూడండి.', lang, fallback: en };
  }
  const parts: string[] = [];
  if (stats.attendance) {
    const names = stats.absentNames.slice(0, 4).join(', ');
    parts.push(
      hi
        ? `${stats.present} बच्चे हाज़िर, ${stats.absent} गैरहाज़िर${names ? `: ${names}` : ''}।`
        : `${stats.present} మంది హాజరు, ${stats.absent} మంది గైర్హాజరు${names ? `: ${names}` : ''}.`,
    );
  }
  if (stats.mdm !== null) parts.push(hi ? `${stats.mdm} मिड-डे मील।` : `${stats.mdm} మధ్యాహ్న భోజనాలు.`);
  if (plan.smsDrafts.length > 0) {
    parts.push(hi ? `${plan.smsDrafts.length} पेरेंट मैसेज तैयार।` : `${plan.smsDrafts.length} తల్లిదండ్రుల మెసేజ్ సిద్ధం.`);
  }
  if (parts.length === 0) {
    parts.push(hi ? `${plan.mutations.length} बदलाव तैयार।` : `${plan.mutations.length} మార్పులు సిద్ధం.`);
  }
  parts.push(hi ? 'सेव करने के लिए confirm बोलिए।' : 'సేవ్ చేయడానికి confirm అని చెప్పండి.');
  return { text: parts.join(' '), lang, fallback: en };
}

export function encouragement(name: string, accuracy: number, lang: Lang): Spoken {
  const first = name.split(' ')[0];
  const good = accuracy >= 0.8;
  const en = good ? `Very good, ${first}!` : `Good try, ${first}. Let's read again tomorrow.`;
  const text =
    lang === 'hi'
      ? good
        ? `बहुत अच्छा ${first}!`
        : `अच्छी कोशिश ${first}, कल फिर पढ़ेंगे।`
      : lang === 'te'
        ? good
          ? `చాలా బాగుంది ${first}!`
          : `మంచి ప్రయత్నం ${first}, రేపు మళ్ళీ చదువుదాం.`
        : en;
  return { text, lang, fallback: en };
}

/** Headteacher's spoken school summary. */
export function spokenSchool(
  classes: { label: string; marked: boolean; present: number; roster: number; meals: number | null }[],
  needAttention: number,
  lang: Lang,
): Spoken {
  const en = [
    'School today.',
    ...classes.map((c) =>
      c.marked
        ? `Class ${c.label}: ${c.present} of ${c.roster} present${c.meals !== null ? `, ${c.meals} meals` : ''}.`
        : `Class ${c.label}: attendance not taken yet.`,
    ),
    needAttention > 0 ? `${needAttention} children need attention.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (lang === 'en') return { text: en, lang, fallback: en };
  const hi = lang === 'hi';
  const text = [
    hi ? 'आज स्कूल में।' : 'ఈ రోజు పాఠశాలలో.',
    ...classes.map((c) =>
      c.marked
        ? hi
          ? `कक्षा ${c.label}: ${c.roster} में से ${c.present} हाज़िर${c.meals !== null ? `, ${c.meals} मील` : ''}।`
          : `తరగతి ${c.label}: ${c.roster} లో ${c.present} మంది హాజరు${c.meals !== null ? `, ${c.meals} భోజనాలు` : ''}.`
        : hi
          ? `कक्षा ${c.label}: हाज़िरी अभी नहीं ली गई।`
          : `తరగతి ${c.label}: హాజరు ఇంకా తీసుకోలేదు.`,
    ),
    needAttention > 0 ? (hi ? `${needAttention} बच्चों पर ध्यान देना है।` : `${needAttention} మంది పిల్లలపై దృష్టి పెట్టాలి.`) : '',
  ]
    .filter(Boolean)
    .join(' ');
  return { text, lang, fallback: en };
}
