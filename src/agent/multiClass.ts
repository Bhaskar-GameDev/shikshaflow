/**
 * Multi-grade classrooms: one teacher, two classes in one room. A command that names
 * two or more of the teacher's classes ("6A mein Ravi absent, 3B mein Aarav absent")
 * is split into one segment per class, and each segment is planned against its own register.
 */

import { romanize } from './translit';

export interface ClassSegment {
  label: string;
  text: string;
}

function labelPattern(label: string): RegExp | null {
  const m = /^(\d{1,2})\s*-?\s*([a-z])$/i.exec(label.trim());
  if (!m) return null;
  return new RegExp(`\\b(?:class|kaksha|taragati|std)?\\s*${m[1]}\\s*-?\\s*${m[2]}\\b`, 'gi');
}

/** Words that join two class names without saying anything about either. */
const GLUE = /\b(?:aur|and|mariyu|tatha|evam|plus|dono|donon|both|rendu|mein|me|lo|ka|ki|ke|ko|class|kaksha|taragati|std|in|of|for|the)\b/gi;

/** Returns one segment per mentioned class, or [] when fewer than two known classes are named. */
export function splitByClass(rawTranscript: string, labels: string[]): ClassSegment[] {
  // Native-script text is split by its Roman spelling, so "कक्षा 6A में … 3B में …" works too.
  const transcript = romanize(rawTranscript);
  const hits: { label: string; index: number }[] = [];
  for (const label of labels) {
    const re = labelPattern(label);
    if (!re) continue;
    for (const m of transcript.matchAll(re)) hits.push({ label, index: m.index ?? 0 });
  }
  if (new Set(hits.map((h) => h.label)).size < 2) return [];
  hits.sort((a, b) => a.index - b.index);
  const segments: ClassSegment[] = [];
  hits.forEach((h, i) => {
    const start = i === 0 ? 0 : h.index;
    const end = hits[i + 1]?.index ?? transcript.length;
    const text = transcript.slice(start, end).replace(/^[\s,;.]+|[\s,;.]+$/g, '');
    const prev = segments[segments.length - 1];
    if (prev && prev.label === h.label) prev.text = `${prev.text} ${text}`;
    else segments.push({ label: h.label, text });
  });
  // The same class named twice in different places: merge into one segment.
  const merged = new Map<string, string>();
  for (const s of segments) merged.set(s.label, merged.has(s.label) ? `${merged.get(s.label)}, ${s.text}` : s.text);
  const out = [...merged.entries()].map(([label, text]) => ({ label, text }));
  // "6A aur 3B dono mein sab present": 6A's own piece is just "6A aur", and the class used to be
  // dropped (SF-41). A class named with nothing said about it shares what was said for the next
  // class in the sentence (or the one before it, when it comes last: "sab present 6A aur 3B mein").
  const body = (seg: ClassSegment): string => {
    const re = labelPattern(seg.label);
    return (re ? seg.text.replace(re, ' ') : seg.text).replace(GLUE, ' ').replace(/[\s,;.:&-]+/g, ' ').trim();
  };
  const bodies = out.map(body);
  return out.map((seg, i) => {
    if (bodies[i] !== '') return seg;
    const donor = bodies.findIndex((b, k) => k > i && b !== '') >= 0 ? bodies.findIndex((b, k) => k > i && b !== '') : bodies.map((b) => b !== '').lastIndexOf(true);
    if (donor < 0) return seg;
    const re = labelPattern(out[donor].label);
    const shared = (re ? out[donor].text.replace(re, ' ') : out[donor].text).replace(/\s+/g, ' ').trim();
    return { label: seg.label, text: `${seg.label} ${shared}` };
  });
}
