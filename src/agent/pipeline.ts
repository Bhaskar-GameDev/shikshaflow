import type { Workbook } from '../types';
import { normName } from './fuzzy';
import { parseWithGemini } from './geminiParser';
import { parseWithGroq } from './groqParser';
import { detectCommand, parseLocal, type ParserContext } from './localParser';
import { assessSignal } from './noise';
import { buildRoster } from './planner';
import { inspectWorkbook, normHeader, type WorkbookSchema } from './schema';
import { isEmptyIntent, type AgentCommand, type ParsedIntent, type ParserSource, type Plan, type TraceStep } from './types';

/**
 * The agent pipeline, in order:
 *   1. Noise gate         - reject garbled audio before it can be misread
 *   2. Schema inspection  - learn the tabs/columns of whatever workbook is open
 *   3. Parse              - local deterministic parser, or Groq when a key is set
 *   4. Route + validate   - planner.ts (fuzzy names, ambiguity, range, maths)
 *   5. Stage              - pending diff card; the workbook is untouched
 *   6. Commit / undo      - commit.ts, only on an explicit teacher action
 * Steps 1-3 live here and are async only because of the optional Groq call.
 */

export interface PipelineInput {
  transcript: string;
  workbook: Workbook;
  noiseDb: number;
  /** Speech-recognition confidence when the transcript came straight from the mic. */
  confidence: number | null;
  groqKey: string;
  groqModel: string;
  /** Google Gemini key; when set (and online) Gemini is the first parser tried. */
  geminiKey?: string;
  online: boolean;
}

export type PipelineResult =
  | { kind: 'noise'; trace: TraceStep[] }
  | { kind: 'command'; command: AgentCommand; trace: TraceStep[] }
  | { kind: 'empty'; trace: TraceStep[]; source: ParserSource; notice: string | null }
  | { kind: 'staged'; intent: ParsedIntent; source: ParserSource; notice: string | null; trace: TraceStep[] };

export function buildParserContext(workbook: Workbook, schema: WorkbookSchema): ParserContext {
  const names = new Set<string>();
  for (const s of [schema.attendance, schema.marks]) {
    const sheet = s ? workbook.sheets.find((x) => x.name === s.name) : undefined;
    if (s && sheet) for (const e of buildRoster(sheet, s)) names.add(e.name);
  }
  const rosterNames = [...names];
  const nameTokens = new Set(rosterNames.flatMap((n) => normName(n).split(' ')));
  const subjectHints = (schema.marks?.subjectColumns ?? [])
    .map((c) => normHeader(c).split('_')[0])
    .filter((h) => h.length >= 3);
  return { rosterNames, nameTokens, subjectHints };
}

export async function runPipeline(input: PipelineInput): Promise<PipelineResult> {
  const trace: TraceStep[] = [];
  const transcript = input.transcript.trim();

  // 1. Noise gate
  const signal = assessSignal(transcript, input.noiseDb, input.confidence);
  trace.push({ id: 'noise', label: 'Noise gate', detail: signal.detail, status: signal.ok ? 'ok' : 'fail' });
  if (!signal.ok) return { kind: 'noise', trace };

  // Spoken control words ("Confirm", "Undo") short-circuit the parser.
  const command = detectCommand(transcript);
  if (command) {
    trace.push({ id: 'parse', label: 'Voice command', detail: `“${command}”`, status: 'ok' });
    return { kind: 'command', command, trace };
  }

  // 2. Schema inspection
  const schema = inspectWorkbook(input.workbook);
  const known = schema.sheets.filter((s) => s.role !== 'unknown');
  trace.push({
    id: 'schema',
    label: 'Inspect workbook',
    detail: `${schema.sheets.length} tabs · ${known.map((s) => `${s.name} = ${s.role}`).join(', ') || 'no recognised tabs'}`,
    status: known.length > 0 ? 'ok' : 'warn',
  });

  // 3. Parse
  let intent: ParsedIntent | null = null;
  let source: ParserSource = 'local';
  let notice: string | null = null;
  const geminiKey = (input.geminiKey ?? '').trim();
  const key = input.groqKey.trim();
  const problems: string[] = [];
  if ((geminiKey || key) && !input.online) {
    notice = 'Offline - used the on-device parser.';
  } else {
    if (geminiKey) {
      try {
        intent = await parseWithGemini({ transcript, schema, classLabel: input.workbook.classLabel, apiKey: geminiKey });
        source = 'gemini';
      } catch (err) {
        problems.push(`Gemini ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
    if (!intent && key) {
      try {
        intent = await parseWithGroq({
          transcript,
          schema,
          classLabel: input.workbook.classLabel,
          apiKey: key,
          model: input.groqModel.trim(),
        });
        source = 'groq';
      } catch (err) {
        problems.push(`Groq ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
    if (problems.length > 0) notice = `${problems.join('; ')}${intent ? '' : ' - used the offline parser instead.'}`;
  }
  if (!intent) intent = parseLocal(transcript, buildParserContext(input.workbook, schema));

  trace.push({
    id: 'parse',
    label: source === 'gemini' ? 'Parse · Gemini' : source === 'groq' ? `Parse · Groq ${input.groqModel}` : 'Parse · local (zero-key)',
    detail: notice ?? describeIntent(intent),
    status: notice ? 'warn' : isEmptyIntent(intent) ? 'fail' : 'ok',
  });

  if (isEmptyIntent(intent)) return { kind: 'empty', trace, source, notice };
  return { kind: 'staged', intent, source, notice, trace };
}

function describeIntent(i: ParsedIntent): string {
  const bits: string[] = [];
  if (i.absentees.length > 0) bits.push(`${i.absentees.length} absent`);
  if (i.allPresent) bits.push('all present');
  if (i.presentNames.length > 0) bits.push(`${i.presentNames.length} marked present`);
  if (i.presentCount !== null) bits.push(`present ${i.presentCount}`);
  if (i.mdmCount !== null) bits.push(`MDM ${i.mdmCount}`);
  if (i.marks) bits.push(`${i.marks.entries.length} ${[i.marks.subject, i.marks.test].filter(Boolean).join(' ')} marks`.replace(/\s+/g, ' '));
  if (i.diary) bits.push(`diary${i.diary.period !== null ? ` period ${i.diary.period}` : ''}`);
  if (i.smsTargets.length > 0 || i.smsAllAbsent) bits.push('parent SMS');
  return bits.length > 0 ? `Understood: ${bits.join(' · ')}` : 'Nothing actionable found';
}

/** Trace steps 4-5, derived from the plan so they stay current as the teacher resolves items. */
export function describePlan(plan: Plan): TraceStep[] {
  const amber = plan.warnings.filter((w) => w.tone !== 'info').length;
  const issues = plan.ambiguities.length + amber;
  return [
    {
      id: 'route',
      label: 'Route to tabs',
      detail: plan.routedTabs.length > 0 ? plan.routedTabs.join(' → ') : 'No tab needs a change',
      status: plan.routedTabs.length > 0 ? 'ok' : 'warn',
    },
    {
      id: 'validate',
      label: 'Validate',
      detail:
        issues === 0
          ? 'Names, ranges and totals check out'
          : [
              plan.ambiguities.length > 0 ? `${plan.ambiguities.length} name to clarify` : '',
              amber > 0 ? `${amber} warning${amber === 1 ? '' : 's'}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
      status: issues === 0 ? 'ok' : 'warn',
    },
    {
      id: 'stage',
      label: 'Stage for confirmation',
      detail:
        plan.blockers > 0
          ? `${plan.headline} · waiting on ${plan.blockers} item${plan.blockers === 1 ? '' : 's'}`
          : `${plan.headline} · waiting for Confirm`,
      status: plan.blockers > 0 ? 'warn' : 'ok',
    },
  ];
}
