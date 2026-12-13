import { detectSpokenDay, extractClass } from './normalize';
import type { Workbook } from '../types';
import { normName } from './fuzzy';
import { parseLocalTurn, parseWithdrawal } from './followUp';
import { parseWithGemini } from './geminiParser';
import { parseWithGroq, type ParserTurnContext } from './groqParser';
import { detectCommand, type ParserContext } from './localParser';
import { changeDate, detectRegisterQuery } from './query';
import { assessSignal } from './noise';
import type { SignalLevel } from '../voice/signal';
import { buildRoster } from './planner';
import { inspectWorkbook, normHeader, type WorkbookSchema } from './schema';
import { checkAgainstTranscript } from './verify';
import { isEmptyIntent, type AgentCommand, type ParsedIntent, type ParserSource, type Plan, type RegisterQuery, type TraceStep } from './types';

/**
 * The agent pipeline, in order:
 *   1. Noise gate         - reject garbled audio before it can be misread
 *   2. Schema inspection  - learn the tabs/columns of whatever workbook is open
 *   3. Parse              - Gemini, then Groq, then the on-device parser; every attempt is traced
 *   4. Route + validate   - planner.ts (fuzzy names, ambiguity, range, maths)
 *   5. Stage              - pending diff card; the workbook is untouched
 *   6. Commit / undo      - commit.ts, only on an explicit teacher action
 * Steps 1-3 live here and are async only because of the optional Groq call.
 */

export interface PipelineInput {
  transcript: string;
  workbook: Workbook;
  /** How far the voice rose above the background; null for typed text or when no audio level exists. */
  signal: SignalLevel | null;
  /** Speech-recognition confidence when the transcript came straight from the mic. */
  confidence: number | null;
  groqKey: string;
  groqModel: string;
  /** Google Gemini key; when set (and online) Gemini is the first parser tried. */
  geminiKey?: string;
  online: boolean;
  /** Conversation context for follow-ups: register date, the pending preview, the open question. */
  context?: ParserTurnContext;
  /** The intent behind the pending preview, so "Sita nahi, Pooja" can be read against it on this phone. */
  pendingIntent?: ParsedIntent | null;
  /** The current time (injected in tests); used to resolve "yesterday". */
  now?: Date;
  /** Overrides AI_BUDGET_MS (tests). */
  aiBudgetMs?: number;
}

export type PipelineResult =
  | { kind: 'noise'; trace: TraceStep[] }
  | { kind: 'guidance'; message: string; trace: TraceStep[] }
  | { kind: 'command'; command: AgentCommand; trace: TraceStep[] }
  | { kind: 'empty'; trace: TraceStep[]; source: ParserSource; notice: string | null }
  /** A read-only question; nothing is staged. */
  | { kind: 'query'; query: RegisterQuery; source: ParserSource; trace: TraceStep[] }
  /** The parser understood a supported action but needs one more detail. */
  | { kind: 'clarify'; question: string; source: ParserSource; notice: string | null; trace: TraceStep[] }
  /** A preview is pending, the AI failed, and the on-device parser can't tell if this is a follow-up. */
  | { kind: 'unavailable'; notice: string; trace: TraceStep[] }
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

/**
 * The most time the AI brains may take together before the on-device parser answers instead.
 * Each provider has its own timeouts and retries, and stacked up they could keep a teacher
 * waiting about 49 seconds for one command (SF-44).
 */
export const AI_BUDGET_MS = 20000;

export async function runPipeline(input: PipelineInput): Promise<PipelineResult> {
  const trace: TraceStep[] = [];
  const transcript = input.transcript.trim();

  // 1. Noise gate
  const signal = assessSignal(transcript, input.signal, input.confidence);
  trace.push({ id: 'noise', label: 'Noise gate', detail: signal.detail, status: signal.ok ? 'ok' : 'fail' });
  if (!signal.ok) return { kind: 'noise', trace };

  // Spoken control words ("Confirm", "Undo") short-circuit the parser.
  const command = detectCommand(transcript);
  if (command) {
    trace.push({ id: 'parse', label: 'Voice command', detail: `“${command}”`, status: 'ok' });
    return { kind: 'command', command, trace };
  }

  // Read-only questions are answered from data on this phone; they never reach a provider.
  const localQuery = detectRegisterQuery(transcript, input.now ?? new Date(), input.context?.date);
  if (localQuery) {
    const asked = extractClass(transcript).value;
    if (asked && asked !== input.workbook.classLabel.toUpperCase()) {
      const question = `Open Class ${asked} to ask about its register. Class ${input.workbook.classLabel} is open.`;
      trace.push({ id: 'parse', label: 'Check the class', detail: question, status: 'warn' });
      return { kind: 'guidance', message: question, trace };
    }
    trace.push({ id: 'parse', label: 'Question · answered on this phone', detail: 'Read from the dated register on this phone', status: 'ok' });
    return { kind: 'query', query: localQuery, source: 'local', trace };
  }

  // 2. Schema inspection
  const { problem } = changeDate(transcript, input.now ?? new Date());
  if (problem) {
    trace.push({ id: 'date', label: 'Check the register date', detail: problem, status: 'warn' });
    return { kind: 'guidance', message: problem, trace };
  }
  const schema = inspectWorkbook(input.workbook);
  const known = schema.sheets.filter((s) => s.role !== 'unknown');
  trace.push({
    id: 'schema',
    label: 'Inspect workbook',
    detail: `${schema.sheets.length} tabs · ${known.map((s) => `${s.name} = ${s.role}`).join(', ') || 'no recognised tabs'}`,
    status: known.length > 0 ? 'ok' : 'warn',
  });

  // 3. Parse: Gemini -> Groq -> on-device, each attempt recorded in the trace.
  let intent: ParsedIntent | null = null;
  let source: ParserSource = 'local';
  let notice: string | null = null;
  const geminiKey = (input.geminiKey ?? '').trim();
  const key = input.groqKey.trim();
  const hasPending = (input.context?.pending?.length ?? 0) > 0;
  const problems: string[] = [];
  let aiFailed = false;
  const parserContext = buildParserContext(input.workbook, schema);
  // "Sita nahi, Pooja" against a waiting preview is a fixed shape that names a student already in
  // it, so it is read on this phone whichever brain is set up.
  const swap = hasPending && input.pendingIntent ? parseWithdrawal(transcript, parserContext, input.pendingIntent) : null;
  if (swap) {
    intent = swap;
  } else if ((geminiKey || key) && !input.online) {
    notice = 'Offline - used the on-device parser.';
    aiFailed = true;
    trace.push({ id: 'provider-offline', label: 'AI brain', detail: 'Skipped: this phone is offline', status: 'warn' });
  } else {
    const deadline = Date.now() + (input.aiBudgetMs ?? AI_BUDGET_MS);
    /** Waits for a provider only as long as the shared budget allows; a late answer is ignored. */
    const within = <T,>(start: () => Promise<T>): Promise<T> => {
      const left = deadline - Date.now();
      if (left <= 0) return Promise.reject(new Error('skipped: the AI was taking too long'));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`took too long (no answer in ${Math.round(left / 1000)} s)`)), left);
      });
      return Promise.race([start(), late]).finally(() => clearTimeout(timer));
    };
    if (geminiKey) {
      try {
        let answered = '';
        intent = await within(() =>
          parseWithGemini({
            transcript,
            schema,
            classLabel: input.workbook.classLabel,
            apiKey: geminiKey,
            context: input.context,
            onAnswered: ({ model, ms }) => (answered = ` · ${model} in ${(ms / 1000).toFixed(1)} s`),
          }),
        );
        source = 'gemini';
        trace.push({ id: 'provider-gemini', label: 'Gemini', detail: `Answered with a valid result${answered}`, status: 'ok' });
      } catch (err) {
        const why = err instanceof Error ? err.message : 'failed';
        problems.push(`Gemini ${why}`);
        trace.push({ id: 'provider-gemini', label: 'Gemini', detail: `Failed: ${why}`, status: 'fail' });
      }
    }
    if (!intent && key) {
      try {
        intent = await within(() =>
          parseWithGroq({
            transcript,
            schema,
            classLabel: input.workbook.classLabel,
            apiKey: key,
            model: input.groqModel.trim(),
            context: input.context,
          }),
        );
        source = 'groq';
        trace.push({ id: 'provider-groq', label: `Groq ${input.groqModel}`, detail: 'Answered with a valid result', status: 'ok' });
      } catch (err) {
        const why = err instanceof Error ? err.message : 'failed';
        problems.push(`Groq ${why}`);
        trace.push({ id: 'provider-groq', label: `Groq ${input.groqModel}`, detail: `Failed: ${why}`, status: 'fail' });
      }
    }
    if (problems.length > 0) {
      notice = `${problems.join('; ')}${intent ? '' : ' - used the offline parser instead.'}`;
      aiFailed = !intent;
    }
  }
  if (!intent) {
    const local = parseLocalTurn(transcript, parserContext, hasPending, input.pendingIntent ?? null);
    // With a preview pending and the AI down, only a clear follow-up ("sorry, make that 16",
    // "also ...") may touch it. Anything else is left for the teacher to repeat: an unrelated
    // on-device parse must never silently replace the preview.
    if (aiFailed && hasPending && (local.turn ?? 'new') === 'new') {
      trace.push({ id: 'parse', label: 'On-device parser', detail: 'Not used: it cannot tell whether this changes the pending preview', status: 'warn' });
      return { kind: 'unavailable', notice: notice ?? 'The AI brain could not be reached.', trace };
    }
    intent = local;
  }

  // An AI answer is checked against the words actually said; anything it added on its own is
  // held for a deliberate yes (SF-21). The on-device parser only ever uses words from the transcript.
  if (source !== 'local' && intent.turn !== 'answer' && intent.turn !== 'clarify') {
    const followUp = intent.turn === 'add' || intent.turn === 'correct' || (intent.reviseValue ?? null) !== null;
    const check = checkAgainstTranscript(intent, transcript, followUp ? (input.context?.pending ?? []) : [], parserContext.nameTokens);
    if (check.unverified.length > 0) {
      intent = { ...intent, unverified: check.unverified };
      trace.push({ id: 'verify', label: 'Check against what was said', detail: `Not found in your words: ${check.unverified.join(' · ')}`, status: 'warn' });
    }
  }

  const handledBy = source === 'gemini' ? 'Gemini' : source === 'groq' ? `Groq ${input.groqModel}` : 'the on-device parser';
  if (intent.query) {
    trace.push({ id: 'parse', label: `Question · understood by ${handledBy}`, detail: 'Read-only lookup in saved attendance - nothing is staged', status: 'ok' });
    return { kind: 'query', query: intent.query, source, trace };
  }
  if (intent.turn === 'clarify' && intent.clarification) {
    trace.push({ id: 'parse', label: `Understood by ${handledBy}`, detail: `Needs more information: ${intent.clarification}`, status: 'warn' });
    return { kind: 'clarify', question: intent.clarification, source, notice, trace };
  }

  const actionable = !isEmptyIntent(intent) || (intent.reviseValue ?? null) !== null || (intent.turn === 'answer' && !!intent.answer);
  trace.push({
    id: 'parse',
    label: `Understood by ${handledBy}`,
    detail: !actionable ? (notice ? `${notice} Nothing actionable found.` : 'Transcript unclear: no register change found in it') : notice ? `${describeTurn(intent)} · ${notice}` : describeTurn(intent),
    status: !actionable ? 'fail' : notice ? 'warn' : 'ok',
  });

  if (!actionable) return { kind: 'empty', trace, source, notice };
  // Whichever parser understood it, a day other than the register date said in the command
  // ("kal", "yesterday") is caught here so the planner can ask before saving to the wrong day.
  if (!intent.day) intent = { ...intent, day: detectSpokenDay(transcript) };
  return { kind: 'staged', intent, source, notice, trace };
}

function describeTurn(i: ParsedIntent): string {
  const what = (i.reviseValue ?? null) !== null ? `Change a pending value to ${i.reviseValue}` : i.turn === 'answer' ? `Answer: ${i.answer}` : describeIntent(i);
  const turn = i.turn === 'add' ? 'Addition to the preview' : i.turn === 'correct' ? 'Correction to the preview' : i.turn === 'answer' ? 'Reply to the open question' : null;
  return turn ? `${turn} · ${what}` : what;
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
  // Changes that are easy to miss in a long reply are always named, so the trace never hides them.
  if (i.addStudents?.length) bits.push(`add ${i.addStudents.length} student${i.addStudents.length === 1 ? '' : 's'}`);
  if (i.removeStudents?.length) bits.push(`REMOVE ${i.removeStudents.length} student${i.removeStudents.length === 1 ? '' : 's'}`);
  if (i.updateStudents?.length) bits.push(`update ${i.updateStudents.length} student detail${i.updateStudents.length === 1 ? '' : 's'}`);
  if (i.edits?.length) bits.push(`${i.edits.length} register edit${i.edits.length === 1 ? '' : 's'} (${[...new Set(i.edits.map((e) => e.op))].join(', ')})`);
  if (i.day) bits.push(`said “${i.day}”`);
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
