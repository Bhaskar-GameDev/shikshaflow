import type { Lang } from '../types';
import { detectLanguage } from './localParser';
import type { WorkbookSchema } from './schema';
import { emptyIntent, type MarkEntry, type ParsedIntent } from './types';

/**
 * Optional LLM mode. When the teacher saves a Groq API key in Settings, the
 * transcript is sent to Groq with the active workbook's tab/column schema and
 * the model must answer with one JSON object in the ParsedIntent shape.
 *
 * The model only extracts meaning. It never sees phone numbers or marks, it
 * never picks between two students, and its output is strictly re-validated
 * here before the deterministic planner (fuzzy match, guardrails, diff) runs.
 * Groq's token-level `json_schema` mode is not offered for
 * llama-3.3-70b-versatile, so this uses JSON Object Mode plus a strict
 * client-side validator; any deviation falls back to the local parser.
 */

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const TIMEOUT_MS = 12000;

/** The contract sent to the model, and enforced by `coerceIntent` below. */
export const INTENT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'language', 'classLabel', 'absentees', 'presentNames', 'allPresent', 'presentCount', 'absentCount',
    'mdmCount', 'marks', 'diary', 'smsTargets', 'smsAllAbsent',
  ],
  properties: {
    language: { enum: ['hi', 'te', 'en'], description: 'hi = Hindi/Hinglish, te = Telugu/Tenglish, en = English' },
    classLabel: { type: ['string', 'null'], description: 'Class and section if spoken, e.g. "6A"' },
    absentees: { type: 'array', items: { type: 'string' }, description: 'Students marked absent, names exactly as spoken' },
    presentNames: { type: 'array', items: { type: 'string' }, description: 'Students explicitly marked present' },
    allPresent: { type: 'boolean', description: 'True for "sab present" / "all present" / "andaru present"' },
    presentCount: { type: ['number', 'null'], description: 'Spoken head-count of present students' },
    absentCount: { type: ['number', 'null'], description: 'Spoken count of absent students when no names are given' },
    mdmCount: { type: ['number', 'null'], description: 'Mid-day meal count' },
    marks: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['subject', 'test', 'entries'],
      properties: {
        subject: { type: ['string', 'null'], description: 'e.g. "Maths"' },
        test: { type: ['string', 'null'], description: 'Compact tag, e.g. "UT2" for Unit Test 2' },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'value'],
            properties: {
              name: { type: 'string' },
              value: { type: ['number', 'string'], description: 'The mark as spoken (do NOT cap it), or "AB" if absent for the test' },
            },
          },
        },
      },
    },
    diary: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['period', 'topic', 'notes', 'presentCount'],
      properties: {
        period: { type: ['number', 'null'] },
        topic: { type: 'string', description: 'Topic covered, in clean English' },
        notes: { type: 'string', description: 'Remaining teacher remarks' },
        presentCount: { type: ['number', 'null'] },
      },
    },
    smsTargets: { type: 'array', items: { type: 'string' }, description: 'Students whose parents should get an SMS' },
    smsAllAbsent: { type: 'boolean', description: 'True when the SMS is for all absent students' },
  },
} as const;

function buildSystemPrompt(schema: WorkbookSchema, classLabel: string): string {
  const tabs = schema.sheets.map((s) => ({
    tab: s.name,
    role: s.role,
    columns: s.columns,
    ...(s.subjectColumns.length > 0 ? { markColumns: s.subjectColumns } : {}),
  }));
  return [
    'You are the command parser inside ShikshaFlow, a voice agent that updates an Indian government school teacher\'s Excel workbook.',
    'The teacher speaks Hinglish, Tenglish (Telugu + English) or English. Extract the meaning of ONE spoken command.',
    '',
    `Active workbook: Class ${classLabel || 'unknown'}. Tabs and columns:`,
    JSON.stringify(tabs),
    '',
    'Rules:',
    '- Respond with ONE JSON object and nothing else. It must validate against the JSON Schema below. Include every required key.',
    '- Copy student names exactly as spoken. Never add a surname, never correct spelling, never choose between two students.',
    '- Copy numbers exactly as spoken, even if they look wrong (a mark of 25 out of 20 stays 25). Validation happens later.',
    '- Use "marks" only for test/exam marks, "diary" only for a teaching diary entry (period, topic, notes). Otherwise both are null.',
    '- In a marks command "absent" means the student missed the test: value "AB". Do not put that student in "absentees".',
    '- In a diary command put the head-count in diary.presentCount, not in presentCount.',
    '- Vocabulary: absent = nahi aaya / raledu / gair haazir; present = upasthit / vacharu; MDM = mid-day meal / khana / bhojanam; aur / mariyu = and.',
    '',
    'JSON Schema:',
    JSON.stringify(INTENT_JSON_SCHEMA),
  ].join('\n');
}

class IntentSchemaError extends Error {}

function fail(path: string, expected: string): never {
  throw new IntentSchemaError(`${path} must be ${expected}`);
}

function asObject(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(path, 'an object');
  return v as Record<string, unknown>;
}
function asStringArray(v: unknown, path: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) fail(path, 'an array of strings');
  return (v as string[]).map((s) => s.trim()).filter(Boolean);
}
function asCount(v: unknown, path: string): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100000) fail(path, 'a non-negative number or null');
  return v;
}
function asBool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, 'a boolean');
  return v;
}
function asText(v: unknown, path: string): string {
  if (typeof v !== 'string') fail(path, 'a string');
  return v.trim();
}
function asNullableText(v: unknown, path: string): string | null {
  if (v === null || v === undefined) return null;
  const s = asText(v, path);
  return s === '' ? null : s;
}

/** Strict validation of the model's JSON. Throws on any deviation from the contract. */
export function coerceIntent(raw: unknown, fallbackLang: Lang): ParsedIntent {
  const o = asObject(raw, 'response');
  const intent = emptyIntent(fallbackLang);
  if (o.language === 'hi' || o.language === 'te' || o.language === 'en') intent.language = o.language;
  intent.classLabel = asNullableText(o.classLabel, 'classLabel');
  intent.absentees = asStringArray(o.absentees, 'absentees');
  intent.presentNames = asStringArray(o.presentNames, 'presentNames');
  intent.allPresent = asBool(o.allPresent, 'allPresent');
  intent.presentCount = asCount(o.presentCount, 'presentCount');
  intent.absentCount = asCount(o.absentCount, 'absentCount');
  intent.mdmCount = asCount(o.mdmCount, 'mdmCount');
  intent.smsTargets = asStringArray(o.smsTargets, 'smsTargets');
  intent.smsAllAbsent = asBool(o.smsAllAbsent, 'smsAllAbsent');

  if (o.marks !== null && o.marks !== undefined) {
    const m = asObject(o.marks, 'marks');
    if (!Array.isArray(m.entries)) fail('marks.entries', 'an array');
    const entries: MarkEntry[] = (m.entries as unknown[]).map((item, i) => {
      const e = asObject(item, `marks.entries[${i}]`);
      const name = asText(e.name, `marks.entries[${i}].name`);
      const v = e.value;
      if (typeof v === 'number' && Number.isFinite(v)) return { name, value: v };
      if (typeof v === 'string') {
        if (/^(ab|absent|a)$/i.test(v.trim())) return { name, value: 'AB' };
        const n = Number(v.trim());
        if (v.trim() !== '' && Number.isFinite(n)) return { name, value: n };
      }
      return fail(`marks.entries[${i}].value`, 'a number or "AB"');
    });
    intent.marks = {
      subject: asNullableText(m.subject, 'marks.subject'),
      test: asNullableText(m.test, 'marks.test')?.toUpperCase().replace(/[^A-Z0-9]/g, '') ?? null,
      entries: entries.filter((e) => e.name !== ''),
    };
  }

  if (o.diary !== null && o.diary !== undefined) {
    const d = asObject(o.diary, 'diary');
    intent.diary = {
      period: asCount(d.period, 'diary.period'),
      topic: asText(d.topic ?? '', 'diary.topic'),
      notes: asText(d.notes ?? '', 'diary.notes'),
      presentCount: asCount(d.presentCount, 'diary.presentCount'),
    };
  }
  return intent;
}

export interface GroqArgs {
  transcript: string;
  schema: WorkbookSchema;
  classLabel: string;
  apiKey: string;
  model: string;
}

export async function parseWithGroq(args: GroqArgs): Promise<ParsedIntent> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${args.apiKey}`,
      },
      body: JSON.stringify({
        model: args.model,
        temperature: 0,
        max_tokens: 900,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildSystemPrompt(args.schema, args.classLabel) },
          { role: 'user', content: `Teacher said: """${args.transcript}"""\nReturn the JSON object.` },
        ],
      }),
    });
    if (!res.ok) {
      const reason =
        res.status === 401 ? 'API key rejected (401)' : res.status === 429 ? 'rate limit reached (429)' : `HTTP ${res.status}`;
      throw new Error(reason);
    }
    const body: unknown = await res.json();
    const content = (body as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('empty response');
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error('response was not valid JSON');
    }
    return coerceIntent(parsed, detectLanguage(args.transcript));
  } catch (err) {
    if (err instanceof IntentSchemaError) throw new Error(`response broke the schema: ${err.message}`);
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('timed out');
    if (err instanceof TypeError) throw new Error('network unreachable');
    throw err instanceof Error ? err : new Error('unknown error');
  } finally {
    clearTimeout(timer);
  }
}
