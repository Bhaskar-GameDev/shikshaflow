/**
 * Multi-grade classrooms: one teacher, two classes in one room. A command that names
 * two or more of the teacher's classes ("6A mein Ravi absent, 3B mein Aarav absent")
 * is split into one segment per class, and each segment is planned against its own register.
 */

export interface ClassSegment {
  label: string;
  text: string;
}

function labelPattern(label: string): RegExp | null {
  const m = /^(\d{1,2})\s*-?\s*([a-z])$/i.exec(label.trim());
  if (!m) return null;
  return new RegExp(`\\b(?:class|kaksha|taragati|std)?\\s*${m[1]}\\s*-?\\s*${m[2]}\\b`, 'gi');
}

/** Returns one segment per mentioned class, or [] when fewer than two known classes are named. */
export function splitByClass(transcript: string, labels: string[]): ClassSegment[] {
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
  return [...merged.entries()].map(([label, text]) => ({ label, text }));
}
