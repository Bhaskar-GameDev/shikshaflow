/**
 * Devanagari and Telugu script -> the romanised Hindi / Telugu the on-device parser reads (SF-26).
 *
 * Cloud speech engines (Groq Whisper with language=hi/te, sometimes Sarvam) answer in native
 * script, and teachers type in it too. The on-device parser only knows Roman letters, so
 * "रवि नहीं आया" used to be "not understood". This is a spelling conversion, not a translation:
 * "रवि नहीं आया" -> "ravi nahin aaya", "రవి రాలేదు" -> "ravi raaledu". Names come out close enough
 * for the roster's fuzzy/phonetic matching ("सीता" -> "sita").
 *
 * The AI parsers still get the original text; only on-device reading uses this.
 */

const DEVANAGARI = /[ऀ-ॿ]/;
const TELUGU = /[ఀ-౿]/;

export type NativeScript = 'hi' | 'te';

/** Which Indian script the text uses, or null when it is already in Roman letters. */
export function nativeScript(text: string): NativeScript | null {
  if (DEVANAGARI.test(text)) return 'hi';
  if (TELUGU.test(text)) return 'te';
  return null;
}

interface ScriptTable {
  consonants: Record<string, string>;
  vowels: Record<string, string>;
  matras: Record<string, string>;
  virama: string;
  /** Marks that follow a syllable (nasal dot, visarga). */
  marks: Record<string, string>;
  digitZero: number;
  /** Hindi drops the unwritten "a" at the end of words and between some syllables; Telugu never does. */
  dropsInherentA: boolean;
}

const HI: ScriptTable = {
  consonants: {
    क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
    ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
    प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh', ष: 'sh',
    स: 's', ह: 'h', ळ: 'l',
    // Precomposed nukta letters (the combining nukta is handled in the loop).
    'क़': 'k', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y',
  },
  vowels: { अ: 'a', आ: 'aa', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e' },
  matras: { 'ा': 'aa', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' },
  virama: '्',
  marks: { 'ं': 'n', 'ँ': 'n', 'ः': 'h' },
  digitZero: 0x0966,
  dropsInherentA: true,
};

/** A consonant followed by the combining nukta (U+093C). */
const NUKTA: Record<string, string> = { ज: 'z', फ: 'f', ड: 'd', ढ: 'dh', क: 'k', ख: 'kh', ग: 'g' };

const TE: ScriptTable = {
  consonants: {
    క: 'k', ఖ: 'kh', గ: 'g', ఘ: 'gh', ఙ: 'n', చ: 'ch', ఛ: 'chh', జ: 'j', ఝ: 'jh', ఞ: 'n',
    ట: 't', ఠ: 'th', డ: 'd', ఢ: 'dh', ణ: 'n', త: 't', థ: 'th', ద: 'd', ధ: 'dh', న: 'n',
    ప: 'p', ఫ: 'ph', బ: 'b', భ: 'bh', మ: 'm', య: 'y', ర: 'r', ల: 'l', వ: 'v', శ: 'sh', ష: 'sh',
    స: 's', హ: 'h', ళ: 'l', ఱ: 'r',
  },
  vowels: { అ: 'a', ఆ: 'aa', ఇ: 'i', ఈ: 'i', ఉ: 'u', ఊ: 'u', ఋ: 'ru', ఎ: 'e', ఏ: 'e', ఐ: 'ai', ఒ: 'o', ఓ: 'o', ఔ: 'au' },
  matras: { 'ా': 'aa', 'ి': 'i', 'ీ': 'i', 'ు': 'u', 'ూ': 'u', 'ృ': 'ru', 'ె': 'e', 'ే': 'e', 'ై': 'ai', 'ొ': 'o', 'ో': 'o', 'ౌ': 'au' },
  virama: '్',
  marks: { 'ం': 'm', 'ః': 'h', 'ఁ': 'n' },
  digitZero: 0x0c66,
  dropsInherentA: false,
};

interface Syllable {
  /** Consonant sound(s), '' for a bare vowel. */
  onset: string;
  /** The vowel, 'a' when unwritten, '' when a virama removes it. */
  vowel: string;
  /** True when the vowel is the unwritten "a" that Hindi may drop. */
  inherent: boolean;
  tail: string;
}

function romanizeWord(word: string, t: ScriptTable): string {
  const syl: Syllable[] = [];
  const chars = [...word.normalize('NFC')];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c in t.consonants) {
      let onset = t.consonants[c];
      if (chars[i + 1] === '़') {
        onset = NUKTA[c] ?? onset;
        i++;
      }
      const next = chars[i + 1];
      if (next === t.virama) {
        syl.push({ onset, vowel: '', inherent: false, tail: '' });
        i++;
      } else if (next !== undefined && next in t.matras) {
        syl.push({ onset, vowel: t.matras[next], inherent: false, tail: '' });
        i++;
      } else {
        syl.push({ onset, vowel: 'a', inherent: true, tail: '' });
      }
    } else if (c in t.vowels) {
      syl.push({ onset: '', vowel: t.vowels[c], inherent: false, tail: '' });
    } else if (c in t.marks) {
      if (syl.length > 0) syl[syl.length - 1].tail += t.marks[c];
    }
    // Anything else inside a word (zero-width joiners, stray marks) is dropped.
  }
  if (syl.length === 0) return '';

  if (t.dropsInherentA) {
    // The unwritten "a" is silent at the end of a word ("कुमार" = kumar) ...
    const last = syl[syl.length - 1];
    if (last.inherent && !last.tail && syl.length > 1) last.vowel = '';
    // ... and between a sounded syllable and a consonant that carries its own vowel
    // ("लड़का" = ladka, "छोड़कर" = chhodkar). Worked right to left, as the rule is usually stated.
    for (let i = syl.length - 2; i >= 1; i--) {
      const s = syl[i];
      if (s.inherent && !s.tail && syl[i - 1].vowel !== '' && syl[i + 1].onset !== '' && syl[i + 1].vowel !== '') s.vowel = '';
    }
  }

  // Long "aa" is written double only in the first sounded syllable ("aaya", "baaki", "raaledu");
  // later ones are single, the way people type them ("padhaya", "sita", "gaya").
  let sounded = 0;
  let out = '';
  syl.forEach((s, i) => {
    let v = s.vowel;
    if (v !== '') {
      // Also single at the very end of a word after a consonant: "था" = tha, "का" = ka.
      if (v === 'aa' && (sounded > 0 || (i === syl.length - 1 && s.onset !== '' && !s.tail))) v = 'a';
      sounded++;
    }
    // The nasal dot sounds like "m" before p / b / m ("नंबर" = nambar).
    const tail = s.tail === 'n' && /^[pbm]/.test(syl[i + 1]?.onset ?? '') ? 'm' : s.tail;
    out += s.onset + v + tail;
  });
  // A Telugu word-final "m" dot inside a word reads as "n" before a consonant ("అందరూ" = andaru).
  if (t === TE) out = out.replace(/m(?=[kgcjtdnsh])/g, 'n');
  return out;
}

/**
 * Number words written in native script. Hindi numbers are single words, so they go straight to
 * digits (the Roman spellings vary too much to match: "तीस" would come out "tis", not "tees").
 * "दो" is left alone: it is both "two" and "give", and the parser already tells them apart.
 */
const HI_NUMBERS: Record<string, number> = {
  एक: 1, तीन: 3, चार: 4, पाँच: 5, पांच: 5, छह: 6, छः: 6, छे: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
  ग्यारह: 11, बारह: 12, तेरह: 13, चौदह: 14, पंद्रह: 15, पन्द्रह: 15, सोलह: 16, सत्रह: 17, अठारह: 18, उन्नीस: 19,
  बीस: 20, इक्कीस: 21, बाईस: 22, तेईस: 23, चौबीस: 24, पच्चीस: 25, छब्बीस: 26, सत्ताईस: 27, अट्ठाईस: 28, उनतीस: 29,
  तीस: 30, इकतीस: 31, बत्तीस: 32, तैंतीस: 33, चौंतीस: 34, पैंतीस: 35, छत्तीस: 36, सैंतीस: 37, अड़तीस: 38, उनतालीस: 39,
  चालीस: 40, इकतालीस: 41, बयालीस: 42, तैंतालीस: 43, चवालीस: 44, पैंतालीस: 45, छियालीस: 46, सैंतालीस: 47, अड़तालीस: 48,
  उनचास: 49, पचास: 50, इक्यावन: 51, बावन: 52, तिरपन: 53, चौवन: 54, पचपन: 55, छप्पन: 56, सत्तावन: 57, अट्ठावन: 58,
  उनसठ: 59, साठ: 60,
};

/** Telugu units and tens become the Roman words the parser adds up ("ముప్పై ఎనిమిది" = muppai enimidi = 38). */
const TE_NUMBERS: Record<string, string> = {
  ఒకటి: 'okati', రెండు: 'rendu', మూడు: 'moodu', నాలుగు: 'naalugu', ఐదు: 'aidu', అయిదు: 'aidu', ఆరు: 'aaru', ఏడు: 'edu',
  ఎనిమిది: 'enimidi', తొమ్మిది: 'tommidi', పది: '10', పదకొండు: '11', పన్నెండు: '12', పదమూడు: '13', పద్నాలుగు: '14',
  పదిహేను: '15', పదహారు: '16', పదిహేడు: '17', పద్దెనిమిది: '18', పంతొమ్మిది: '19', ఇరవై: 'iravai', ముప్పై: 'muppai',
  నలభై: 'nalabhai', యాభై: 'yabhai', అరవై: 'aravai',
};

/**
 * Romanised spellings this converter produces -> the spelling the parser's word lists use.
 * Mostly English words written in native script ("एब्सेंट") and a few v/w and vowel variants.
 */
const ALIASES: Record<string, string> = {
  // English words in Devanagari / Telugu letters
  ebsent: 'absent', aibsent: 'absent', ebsant: 'absent', absant: 'absent', abset: 'absent', aabsent: 'absent',
  prejent: 'present', prezent: 'present', prejant: 'present', prezant: 'present', prisent: 'present', prijent: 'present',
  emdiem: 'mdm', emdiyem: 'mdm', esemes: 'sms', esemas: 'sms', maisej: 'message', mesej: 'message', messej: 'message',
  maarks: 'marks', maark: 'mark', klaas: 'class', klas: 'class', rol: 'roll', nambar: 'number',
  yunit: 'unit', maiths: 'maths', maith: 'math', meths: 'maths', sains: 'science', saayans: 'science',
  ingalish: 'english', inglish: 'english', kanpharm: 'confirm', kanfarm: 'confirm', kanfrm: 'confirm',
  andu: 'undo', ando: 'undo', kainsal: 'cancel', kensal: 'cancel', sev: 'save', pirad: 'period', piriyad: 'period',
  // Hindi spelling variants
  men: 'mein', aai: 'aayi', aae: 'aaye', gai: 'gayi', gae: 'gaye', vaapas: 'wapas', vo: 'wo', vaale: 'wale',
  vaalon: 'walon', vijnan: 'vigyan', angreji: 'angrezi', hajiri: 'haziri', haajiri: 'haziri',
  sivaay: 'siwaay', sivaaye: 'siwaye', chhodakar: 'chhodkar', chhodake: 'chhodke',
  // Telugu spelling variants
  iroju: 'eeroju', ivaala: 'ivala', vachcharu: 'vacharu', vachchadu: 'vachadu', vachchindi: 'vachindi',
  vachchaaru: 'vacharu', haajaru: 'present', gairhaajaru: 'absent', andarini: 'andaru', andaruu: 'andaru',
  tarugati: 'taragati', maarkulu: 'markulu',
  // Names whose usual English spelling is far from the letters: "రావు" / "राव" is written Rao.
  raavu: 'rao', raav: 'rao',
};

/**
 * Converts any Devanagari or Telugu in the text to Roman letters; Roman text passes through
 * untouched (so does text with no native script at all, byte for byte).
 */
export function romanize(text: string): string {
  if (!nativeScript(text)) return text;
  let out = text.normalize('NFC');
  // Native digits and the danda (the Hindi full stop).
  out = out.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - HI.digitZero)).replace(/[౦-౯]/g, (d) => String(d.charCodeAt(0) - TE.digitZero));
  out = out.replace(/[।॥]/g, '. ');
  const convert = (word: string, t: ScriptTable): string => {
    const w = word.normalize('NFC');
    if (t === HI && w in HI_NUMBERS) return String(HI_NUMBERS[w]);
    if (t === TE && w in TE_NUMBERS) return TE_NUMBERS[w];
    const roman = romanizeWord(w, t);
    return ALIASES[roman] ?? roman;
  };
  out = out.replace(/[ऀ-ॣ॰-ॿ‌‍]+/g, (w) => (DEVANAGARI.test(w) ? convert(w.replace(/[‌‍]/g, ''), HI) : ''));
  out = out.replace(/[ఀ-౥౰-౿‌‍]+/g, (w) => (TELUGU.test(w) ? convert(w.replace(/[‌‍]/g, ''), TE) : ''));
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}
