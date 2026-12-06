import type { AttendanceHistory, Row } from '../types';
import type { ReadingCheck } from './reading';

/** Per-student facts for the profile screen and the "needs attention" alert. Pure functions. */

/** Below this attendance percentage a student is flagged. Compared against the unrounded value. */
export const ATTENDANCE_FLOOR = 75;

/**
 * A percentage as shown to the teacher. Whole numbers, except when rounding would lift the value
 * onto a cut-off it is really below: 74.5% used to be shown as "75%" next to a "below 75%" flag, or
 * not flagged at all (SF-43). Those values keep one decimal, cut not rounded (74.96 -> "74.9").
 */
export function pctText(value: number, cutoffs: number[] = [ATTENDANCE_FLOOR]): string {
  const rounded = Math.round(value);
  if (cutoffs.some((c) => value < c && rounded >= c)) return (Math.floor(value * 10 + 1e-9) / 10).toFixed(1); // 1e-9: 0.596 * 100 is 59.59999… in floating point and must still read 59.6
  return String(rounded);
}

export interface AttendanceStats {
  present: number;
  absent: number;
  /** 0..100, NOT rounded, null when nothing is recorded yet. Compare this; show `pctLabel`. */
  pct: number | null;
  /** `pct` for display ("92", or "74.5" just under the 75% line), null when nothing is recorded. */
  pctLabel: string | null;
  /** Consecutive recorded days absent, counting back from the latest recorded day. */
  absentStreak: number;
  /** ISO dates absent in the current month (from `today`), newest first. */
  absentThisMonth: string[];
  /** Latest recorded days, oldest -> newest, for the mini chart. */
  recent: { date: string; status: 'Present' | 'Absent' | '' }[];
}

export function attendanceFor(name: string, history: AttendanceHistory, today: string): AttendanceStats {
  const dates = Object.keys(history)
    .filter((d) => d <= today)
    .sort();
  let present = 0;
  let absent = 0;
  for (const d of dates) {
    const st = history[d]?.[name];
    if (st === 'Present') present++;
    else if (st === 'Absent') absent++;
  }
  let absentStreak = 0;
  for (const d of [...dates].reverse()) {
    const st = history[d]?.[name];
    if (!st) continue;
    if (st === 'Absent') absentStreak++;
    else break;
  }
  const month = today.slice(0, 7);
  const absentThisMonth = dates.filter((d) => d.startsWith(month) && history[d]?.[name] === 'Absent').reverse();
  const recent = dates.slice(-14).map((date) => ({ date, status: history[date]?.[name] ?? '' }));
  const total = present + absent;
  const pct = total > 0 ? (present / total) * 100 : null;
  return { present, absent, pct, pctLabel: pct === null ? null : pctText(pct), absentStreak, absentThisMonth, recent };
}

export interface MarkStat {
  subject: string;
  value: number | 'AB' | null;
  max: number;
}

export function marksFor(name: string, marksRows: Row[], columns: string[]): MarkStat[] {
  const row = marksRows.find((r) => String(r.Student_Name ?? '').trim() === name);
  if (!row) return [];
  const max = Number(row.Max_Marks) || 20;
  return columns
    .filter((c) => c !== 'Roll_No' && c !== 'Student_Name' && c !== 'Max_Marks')
    .map((subject) => {
      const v = row[subject];
      if (typeof v === 'string' && /^(ab|absent)$/i.test(v.trim())) return { subject, value: 'AB' as const, max };
      const n = v === null || v === '' || v === undefined ? NaN : Number(v);
      return { subject, value: Number.isFinite(n) ? n : null, max };
    });
}

export interface Risk {
  name: string;
  reasons: string[];
  /** Higher = more urgent; used for sorting. */
  score: number;
}

const STREAK_ALERT = 3;
const READING_FLOOR = 0.6;
const PASS = 0.35;

/** Flags students who need the teacher's attention, most urgent first. */
export function computeRisks(
  names: string[],
  history: AttendanceHistory,
  today: string,
  marksRows: Row[],
  marksColumns: string[],
  reading: ReadingCheck[],
): Risk[] {
  const risks: Risk[] = [];
  for (const name of names) {
    const reasons: string[] = [];
    let score = 0;
    const att = attendanceFor(name, history, today);
    if (att.absentStreak >= STREAK_ALERT) {
      reasons.push(`Absent ${att.absentStreak} days in a row`);
      score += 10 + att.absentStreak;
    }
    if (att.pct !== null && att.present + att.absent >= 5 && att.pct < ATTENDANCE_FLOOR) {
      reasons.push(`Attendance ${att.pctLabel}%`);
      score += 6;
    }
    const checks = reading.filter((r) => r.student === name).sort((a, b) => a.at.localeCompare(b.at));
    const last = checks[checks.length - 1];
    const prev = checks[checks.length - 2];
    if (last && last.accuracy < READING_FLOOR) {
      // Same rule as attendance: 59.6% must not read "60%" beside a "below 60%" flag.
      reasons.push(`Reading accuracy ${pctText(last.accuracy * 100, [READING_FLOOR * 100])}%`);
      score += 5;
    } else if (last && prev && last.wpm < prev.wpm * 0.8) {
      reasons.push(`Reading speed dropped ${prev.wpm} → ${last.wpm} wpm`);
      score += 4;
    }
    const weak = marksFor(name, marksRows, marksColumns).filter((m) => typeof m.value === 'number' && m.value < m.max * PASS);
    if (weak.length >= 2) {
      reasons.push(`Below pass in ${weak.length} subjects`);
      score += 3;
    }
    if (reasons.length > 0) risks.push({ name, reasons, score });
  }
  return risks.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

/**
 * The WhatsApp / SMS text for a "needs attention" student, built from the actual reasons. It used to
 * say "has been absent" for every student, including ones flagged only for reading or marks (SF-30).
 *
 * `lang` follows the parent-message language in Settings. The Hindi and Telugu texts are written
 * without gendered verb forms, because the register does not record whether a child is a boy or a
 * girl. The name stays in the Latin script exactly as in the register.
 */
export function parentMessage(name: string, classLabel: string, reasons: string[], lang: 'en' | 'hi' | 'te' = 'en'): string {
  const first = name.split(' ')[0];
  const found: { kind: 'streak' | 'attendance' | 'reading' | 'marks'; n: string }[] = [];
  for (const r of reasons) {
    let m: RegExpExecArray | null;
    if ((m = /^Absent (\d+) days in a row/.exec(r))) found.push({ kind: 'streak', n: m[1] });
    else if ((m = /^Attendance ([\d.]+)%/.exec(r))) found.push({ kind: 'attendance', n: m[1] });
    else if (/^Reading/.test(r)) {
      if (!found.some((f) => f.kind === 'reading')) found.push({ kind: 'reading', n: '' });
    } else if ((m = /^Below pass in (\d+) subjects/.exec(r))) found.push({ kind: 'marks', n: m[1] });
  }
  if (lang === 'hi') {
    const line = {
      streak: (n: string) => `${first} लगातार ${n} दिनों से स्कूल से अनुपस्थित है।`,
      attendance: (n: string) => `${first} की उपस्थिति केवल ${n}% है।`,
      reading: () => `${first} को पढ़ने में थोड़ी अतिरिक्त मदद की ज़रूरत है।`,
      marks: (n: string) => `${first} को ${n} विषयों में कठिनाई हो रही है।`,
    };
    const what = found.length === 0 ? `${first} के बारे में आपसे बात करनी है।` : found.map((f) => line[f.kind](f.n)).join(' ');
    return `नमस्ते। यह संदेश ${first} (कक्षा ${classLabel}) के कक्षा अध्यापक की ओर से है। ${what} कृपया मुझे फ़ोन करें ताकि हम बात कर सकें।`;
  }
  if (lang === 'te') {
    const line = {
      streak: (n: string) => `${first} వరుసగా ${n} రోజులుగా పాఠశాలకు రావడం లేదు.`,
      attendance: (n: string) => `${first} హాజరు ${n}% మాత్రమే ఉంది.`,
      reading: () => `${first} కు చదవడంలో కొంత అదనపు సహాయం అవసరం.`,
      marks: (n: string) => `${first} కు ${n} సబ్జెక్టులలో ఇబ్బందిగా ఉంది.`,
    };
    const what = found.length === 0 ? `${first} గురించి మీతో మాట్లాడాలి.` : found.map((f) => line[f.kind](f.n)).join(' ');
    return `నమస్కారం. ఇది ${first} (${classLabel} తరగతి) క్లాస్ టీచర్ నుండి సందేశం. ${what} దయచేసి నాకు ఫోన్ చేయండి, మనం మాట్లాడుకుందాం.`;
  }
  const phrase = {
    streak: (n: string) => `has been absent for ${n} days in a row`,
    attendance: (n: string) => `has come to school on only ${n}% of days`,
    reading: () => 'needs some extra help with reading',
    marks: (n: string) => `is finding ${n} subjects difficult`,
  };
  const parts = found.map((f) => phrase[f.kind](f.n));
  const what = parts.length === 0 ? 'is on my list to talk to you about' : parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Namaste, this is ${first}'s class teacher (Class ${classLabel}). ${first} ${what}. Could you please call me so we can talk?`;
}
