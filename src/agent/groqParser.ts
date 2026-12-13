import { aiRoute } from '../lib/schoolServer';
import type { Lang } from '../types';
import { detectLanguage } from './localParser';
import type { WorkbookSchema } from './schema';
import { emptyIntent, isEmptyIntent, type MarkEntry, type ParsedIntent, type RegisterEdit, type RegisterQuery } from './types';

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
 * client-side validator; invalid replies are reported to the pipeline.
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
    addStudents: {
      type: ['array', 'null'],
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: {
          name: { type: 'string', description: 'Student full name' },
          roll: { type: ['string', 'null'], description: 'Roll number if spoken' },
          phone: { type: ['string', 'null'], description: 'Parent phone number if spoken' },
        },
      },
      description: 'New students to add to the class roster',
    },
    removeStudents: {
      type: ['array', 'null'],
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: ['string', 'null'], description: 'Name of student to remove' },
          roll: { type: ['string', 'null'], description: 'Roll number of student to remove' },
        },
      },
      description: 'Students to remove from the class roster',
    },
    updateStudents: {
      type: ['array', 'null'],
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: ['string', 'null'], description: 'Student name' },
          roll: { type: ['string', 'null'], description: 'Student roll number' },
          phone: { type: ['string', 'null'], description: 'Updated parent phone number' },
        },
      },
      description: 'Students whose details (like parent phone) are being updated',
    },
    turn: {
      enum: ['new', 'add', 'correct', 'clarify', 'answer'],
      description:
        'How this turn relates to the PENDING preview. new = a fresh command. add = adds to the pending preview. correct = revises part of it. clarify = you must ask one question. answer = the teacher is answering the open question. With no pending preview use new (or clarify).',
    },
    clarification: { type: ['string', 'null'], description: 'turn = clarify only: the one short question to ask the teacher' },
    answer: { type: ['string', 'null'], description: 'turn = answer only: the option the teacher chose, copied from the open question' },
    query: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['type', 'day'],
      description: 'A read-only question about the register instead of a change. All change fields stay empty.',
      properties: {
        type: { enum: ['absentees', 'summary', 'meals', 'present-count', 'unmarked', 'student-status'] },
        student: { type: ['string', 'null'], description: 'Name as spoken for student-status' },
        day: { type: 'string', description: '"today", "yesterday", "day-before-yesterday", an explicit YYYY-MM-DD, or "" if no day was said' },
      },
    },
    edits: {
      type: ['array', 'null'],
      description:
        'Any other change to the register: add / remove / rename a column, add a tab, or set one cell. Use the tab and column names from the workbook.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['op', 'sheet'],
        properties: {
          op: { enum: ['addColumn', 'removeColumn', 'renameColumn', 'addSheet', 'setCell'] },
          sheet: { type: 'string', description: 'Tab name, e.g. "Attendance"' },
          column: { type: ['string', 'null'], description: 'Column name (addColumn, removeColumn, renameColumn, setCell)' },
          newName: { type: ['string', 'null'], description: 'New column name (renameColumn)' },
          columns: { type: ['array', 'null'], items: { type: 'string' }, description: 'Columns for a new tab (addSheet)' },
          row: { type: ['string', 'null'], description: 'Student name as spoken, or a 1-based row number (setCell)' },
          value: { type: ['string', 'number', 'null'], description: 'New cell value (setCell)' },
        },
      },
    },
  },
} as const;

/** What the parser is told about the conversation so far. Compact on purpose: no workbook rows, no chat history. */
export interface ParserTurnContext {
  /** Register date the teacher is filling in (YYYY-MM-DD). */
  date: string;
  /** The real current date (YYYY-MM-DD). */
  today: string;
  /** The preview waiting for Confirm, as a few summary lines; null when nothing is pending. */
  pending: string[] | null;
  /** The question the preview is waiting on, with its options; null when there is none. */
  question: string | null;
  classSegment?: string;
}

/** How the transcript is labelled for the model. There is one transcript: speech-to-text output, never a translation. */
export function userMessage(transcript: string): string {
  return `Teacher said (original transcript from speech-to-text or typing; no translation exists): """${transcript}"""\nReturn the JSON object.`;
}

function contextLines(ctx: ParserTurnContext | undefined): string[] {
  if (!ctx) return [];
  return [
    '',
    `Register date being filled in: ${ctx.date}. Today is ${ctx.today}. Changes go to the register date unless the teacher is asking a question about another day.`,
    ctx.pending && ctx.pending.length > 0
      ? `PENDING preview (not saved yet, waiting for the teacher to confirm):\n${ctx.pending.map((l) => `  - ${l}`).join('\n')}`
      : 'PENDING preview: none. This turn cannot be "add", "correct" or "answer".',
    ctx.question ? `OPEN question shown to the teacher: ${ctx.question}` : 'OPEN question: none.',
    '',
    'Follow-up rules (use the PENDING preview above):',
    '- "Sorry, make that 16" / "nahi, 16 karo" / "kaadu, 16": turn = "correct". Return ONLY the item that changes, with the same student name and subject/test as in the pending preview, e.g. marks {"subject":"Maths","test":"UT2","entries":[{"name":"Ravi Kumar","value":16}]}. Do not repeat the other pending items; the app keeps them.',
    '- If "that" could be more than one pending value (two students\' marks, or a mark and an MDM count): turn = "clarify", clarification = one short question naming the choices, and every change field empty.',
    '- "Also mark Sita absent" / "aur Sita bhi absent" / "Sita kuda raledu": turn = "add". Return ONLY the new item.',
    '- "Ravi is present, not absent" after Ravi was staged absent: turn = "correct" with presentNames ["Ravi"] and absentees [].',
    '- If there is an OPEN question and the teacher\'s reply picks one option ("Ravi Teja", "pehla wala", "second one"): turn = "answer" and answer = that option\'s text. Do not create a new command.',
    '- A complete command about something else is turn = "new".',
  ];
}

export function buildSystemPrompt(schema: WorkbookSchema, classLabel: string, ctx?: ParserTurnContext): string {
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
    ...(ctx?.classSegment ? [`This message covers multiple classes. Extract only the part for Class ${classLabel}: ${JSON.stringify(ctx.classSegment)}.`] : []),
    'Rules:',
    '- Respond with ONE JSON object and nothing else. It must validate against the JSON Schema below. Include every required key.',
    '- Copy student names exactly as spoken. Never add a surname, never correct spelling, never choose between two students.',
    '- A student identified by roll number is written as "roll#N" in absentees or presentNames. Convert number words to digits. A roll number is an identifier, never a head count.',
    '- "All are present except roll number forty" means allPresent true and absentees ["roll#40"]. Apply the exceptions after marking the class present. Leave both count fields null unless the teacher also gave a head count.',
    '- Copy numbers exactly as spoken, even if they look wrong (a mark of 25 out of 20 stays 25). Validation happens later.',
    '- Use "marks" only for test/exam marks, "diary" only for a teaching diary entry (period, topic, notes). Otherwise both are null.',
    '- In a marks command "absent" means the student missed the test: value "AB". Do not put that student in "absentees".',
    '- In a diary command put the head-count in diary.presentCount, not in presentCount.',
    '- If adding students (e.g. "Add student Rahul roll 15"): populate addStudents array with name, roll, phone if spoken.',
    '- If removing students (e.g. "Remove student Arjun" or "Roll 5 ko hatao"): populate removeStudents array with name and/or roll.',
    '- If updating student phone or details (e.g. "Prithvi phone number 9848162013"): populate updateStudents array with name and phone.',
    '- For ANY other register change use "edits": "add a Fees column to Attendance" -> {"op":"addColumn","sheet":"Attendance","column":"Fees"}; "remove the Fees column" -> removeColumn; "rename Fees to Fees_Paid" -> renameColumn with newName; "make a Library tab with Book and Due_Date" -> addSheet with columns; "Ravi ka fees 500" -> {"op":"setCell","sheet":"<tab that has the Fees column>","row":"Ravi","column":"Fees","value":500}.',
    '- Every setCell needs "row" (the student name as spoken, or a row number) and "column". If the teacher did not say which student or row, do NOT send a setCell with an empty row: use turn "clarify" and ask which student. To give a new column to the whole class, send only addColumn.',
    '- Prefer the dedicated fields (absentees, marks, diary, mdmCount, addStudents...) when they fit; use edits only for what they cannot express. Never invent a tab or column that the teacher did not mention.',
    '- The teacher may call a tab by what it is for: "marks register" / "attendance sheet" / "meal log" mean the marks / attendance / mdm tab in the list above. In edits, use that real tab name, never the spoken description.',
    '- Vocabulary: absent = nahi aaya / raledu / gair haazir; present = upasthit / vacharu; MDM = mid-day meal / khana / bhojanam; aur / mariyu = and.',
    '- The transcript is the teacher\'s own words (English, Hinglish or Telugu-English). It is never a translation. Read the meaning, not the keywords:',
    '  "Ravi didn\'t come today" = "Ravi aaj nahi aaya" = "Ravi ivala raledu" -> absentees ["Ravi"]. All three are the same change.',
    '  "Ravi is present, not absent" / "Ravi absent nahi hai, aaya hai" -> presentNames ["Ravi"], absentees []. A negated word does not count.',
    '  "Give Ravi 18 in Maths UT2 — sorry, 16" / "Ravi ko 18... nahi nahi 16" -> one mark entry with value 16. When the teacher corrects themselves, keep only the final value.',
    '  "Sita aur Arjun nahi aaye, baaki sab present" -> absentees ["Sita","Arjun"] only; "the rest present" is implied and allPresent stays false.',
    '- Never fill in a missing detail. No student named -> do not pick one. No subject or test said -> leave it null. No mark said -> no entry. For a summary, count, meals, unmarked or student-status question without a date, use the selected register date. For an undated absentee list or an unclear date, use day "". If the command cannot be carried out without the missing detail, use turn = "clarify" and ask for exactly that detail.',
    '- A question such as "Who was absent yesterday?" / "kal kaun absent tha?" / "ninna evaru raledu?" is NOT a change: set query {"type":"absentees","day":"yesterday"} and leave every change field empty.',
    ...contextLines(ctx),
    '',
    'JSON Schema:',
    JSON.stringify(INTENT_JSON_SCHEMA),
  ].join('\n');
}

export class IntentSchemaError extends Error {}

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

  if (Array.isArray(o.addStudents)) {
    intent.addStudents = (o.addStudents as unknown[])
      .map((item, i) => {
        const obj = asObject(item, `addStudents[${i}]`);
        return {
          name: asText(obj.name, `addStudents[${i}].name`),
          roll: asNullableText(obj.roll, `addStudents[${i}].roll`) ?? undefined,
          phone: asNullableText(obj.phone, `addStudents[${i}].phone`) ?? undefined,
        };
      })
      .filter((s) => s.name !== '');
  }

  if (Array.isArray(o.removeStudents)) {
    intent.removeStudents = (o.removeStudents as unknown[])
      .map((item, i) => {
        const obj = asObject(item, `removeStudents[${i}]`);
        return {
          name: asNullableText(obj.name, `removeStudents[${i}].name`) ?? undefined,
          roll: asNullableText(obj.roll, `removeStudents[${i}].roll`) ?? undefined,
        };
      })
      .filter((s) => s.name || s.roll);
  }

  if (Array.isArray(o.updateStudents)) {
    intent.updateStudents = (o.updateStudents as unknown[])
      .map((item, i) => {
        const obj = asObject(item, `updateStudents[${i}]`);
        return {
          name: asNullableText(obj.name, `updateStudents[${i}].name`) ?? undefined,
          roll: asNullableText(obj.roll, `updateStudents[${i}].roll`) ?? undefined,
          phone: asNullableText(obj.phone, `updateStudents[${i}].phone`) ?? undefined,
        };
      })
      .filter((s) => s.name || s.roll || s.phone);
  }

  if (o.turn !== undefined && o.turn !== null) {
    if (o.turn !== 'new' && o.turn !== 'add' && o.turn !== 'correct' && o.turn !== 'clarify' && o.turn !== 'answer') fail('turn', 'one of new, add, correct, clarify, answer');
    intent.turn = o.turn;
  }
  intent.clarification = asNullableText(o.clarification, 'clarification');
  intent.answer = asNullableText(o.answer, 'answer');
  if (intent.turn === 'clarify' && !intent.clarification) fail('clarification', 'a question when turn is "clarify"');
  if (o.query !== null && o.query !== undefined) {
    const q = asObject(o.query, 'query');
    const types = INTENT_JSON_SCHEMA.properties.query.properties.type.enum;
    if (!types.some((t) => t === q.type)) fail('query.type', 'a supported register question');
    const day = typeof q.day === 'string' ? q.day.trim().toLowerCase() : fail('query.day', 'a string');
    if (day !== '' && day !== 'today' && day !== 'yesterday' && day !== 'day-before-yesterday' && !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      fail('query.day', '"today", "yesterday", "day-before-yesterday", YYYY-MM-DD or ""');
    }
    const student = asNullableText(q.student, 'query.student');
    if (q.type === 'student-status' && !student) fail('query.student', 'the student name');
    intent.query = { type: q.type as RegisterQuery['type'], day, ...(student ? { student } : {}) };
  }

  if (Array.isArray(o.edits)) {
    // One incomplete edit must not sink the whole reply: it is skipped, the rest is kept, and
    // the teacher is asked for the missing detail (never filled in by guessing).
    const missing: string[] = [];
    const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
    intent.edits = (o.edits as unknown[]).flatMap((item, i): RegisterEdit[] => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
      const e = item as Record<string, unknown>;
      const op = e.op;
      if (op !== 'addColumn' && op !== 'removeColumn' && op !== 'renameColumn' && op !== 'addSheet' && op !== 'setCell') {
        return fail(`edits[${i}].op`, 'one of addColumn, removeColumn, renameColumn, addSheet, setCell');
      }
      const sheet = text(e.sheet);
      const column = text(e.column);
      if (!sheet) {
        missing.push(op === 'addSheet' ? 'What should the new tab be called?' : 'Which tab should I change?');
        return [];
      }
      if (op === 'addSheet') {
        const columns = Array.isArray(e.columns) ? e.columns.map(text).filter(Boolean) : [];
        return [{ op, sheet, columns }];
      }
      if (!column) {
        missing.push(`Which column in ${sheet}?`);
        return [];
      }
      if (op === 'addColumn' || op === 'removeColumn') return [{ op, sheet, column }];
      if (op === 'renameColumn') {
        const newName = text(e.newName);
        if (!newName) {
          missing.push(`What should “${column}” be renamed to?`);
          return [];
        }
        return [{ op, sheet, column, newName }];
      }
      const row = text(e.row);
      if (!row) {
        missing.push(`Which student or row should I change in “${column}”? Say the name, for example “Ravi Kumar ka ${column} …”.`);
        return [];
      }
      const v = e.value;
      const value = v === null || v === undefined ? null : typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? v : null;
      return [{ op, sheet, row, column, value }];
    });
    if (missing.length > 0) {
      if (isEmptyIntent(intent) && intent.turn !== 'clarify' && !intent.query) {
        intent.turn = 'clarify';
        intent.clarification = missing[0];
      } else {
        intent.unparsed.push(...missing.map((q) => `one change was skipped - ${q}`));
      }
    }
  }

  return intent;
}

export interface GroqArgs {
  transcript: string;
  schema: WorkbookSchema;
  classLabel: string;
  apiKey: string;
  model: string;
  context?: ParserTurnContext;
}

export async function parseWithGroq(args: GroqArgs): Promise<ParsedIntent> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const route = aiRoute('groq-chat', args.apiKey, { url: ENDPOINT, headers: { Authorization: `Bearer ${args.apiKey}` } });
    const res = await fetch(route.url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...route.headers },
      body: JSON.stringify({
        model: args.model,
        temperature: 0,
        max_tokens: 900,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildSystemPrompt(args.schema, args.classLabel, args.context) },
          { role: 'user', content: userMessage(args.transcript) },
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
