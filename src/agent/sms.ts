import type { Lang } from '../types';

export interface SmsContext {
  lang: Lang;
  kind: 'absence' | 'marks' | 'general';
  studentName: string;
  roll: string;
  classLabel: string;
  /** DD-MM-YYYY */
  date: string;
  marks?: { label: string; score: number; max: number | null };
}

/**
 * Drafts the parent SMS in the teacher's own language. Student names stay in
 * the Latin script exactly as written in the register, so parents and the
 * school office see the same spelling.
 */
export function composeSms(c: SmsContext): string {
  const cls = c.classLabel || '-';
  const roll = c.roll || '-';
  if (c.kind === 'absence') {
    switch (c.lang) {
      case 'hi':
        return `नमस्ते। आपका बच्चा ${c.studentName} (कक्षा ${cls}, रोल नं. ${roll}) आज ${c.date} को स्कूल में अनुपस्थित है। कृपया कारण बताएं। - कक्षा अध्यापक`;
      case 'te':
        return `నమస్కారం. మీ బిడ్డ ${c.studentName} (${cls} తరగతి, రోల్ నం. ${roll}) ఈ రోజు ${c.date} పాఠశాలకు హాజరు కాలేదు. దయచేసి కారణం తెలియజేయండి. - క్లాస్ టీచర్`;
      default:
        return `Dear Parent, your child ${c.studentName} (Class ${cls}, Roll ${roll}) is absent from school today, ${c.date}. Please inform the class teacher of the reason. - Class Teacher`;
    }
  }
  if (c.kind === 'marks' && c.marks) {
    const score = c.marks.max !== null ? `${c.marks.score}/${c.marks.max}` : String(c.marks.score);
    switch (c.lang) {
      case 'hi':
        return `नमस्ते। ${c.studentName} (कक्षा ${cls}) को ${c.marks.label} में ${score} अंक मिले हैं। - कक्षा अध्यापक`;
      case 'te':
        return `నమస్కారం. ${c.studentName} (${cls} తరగతి) కు ${c.marks.label} లో ${score} మార్కులు వచ్చాయి. - క్లాస్ టీచర్`;
      default:
        return `Dear Parent, ${c.studentName} (Class ${cls}) scored ${score} in ${c.marks.label}. - Class Teacher`;
    }
  }
  switch (c.lang) {
    case 'hi':
      return `नमस्ते। ${c.studentName} (कक्षा ${cls}) के बारे में बात करने के लिए कृपया कक्षा अध्यापक से संपर्क करें। - कक्षा अध्यापक`;
    case 'te':
      return `నమస్కారం. ${c.studentName} (${cls} తరగతి) గురించి మాట్లాడటానికి దయచేసి క్లాస్ టీచర్‌ను సంప్రదించండి. - క్లాస్ టీచర్`;
    default:
      return `Dear Parent, please contact the class teacher regarding ${c.studentName} (Class ${cls}). - Class Teacher`;
  }
}
