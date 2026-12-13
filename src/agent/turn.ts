import type { SignalLevel } from '../voice/signal';
import { toISODate, uid } from '../lib/dates';
import { atDate } from '../lib/dayAttendance';
import type { AttendanceHistory, SmsLangSetting, Workbook } from '../types';
import {
  answerValueQuestion,
  applyRevision,
  mergeIntent,
  openQuestionText,
  reviseTargets,
  summarizePending,
  valueQuestion,
} from './followUp';
import type { ParserTurnContext } from './groqParser';
import { runPipeline } from './pipeline';
import { applyFix, buildPlan } from './planner';
import { answerRegisterQuery, detectRegisterQuery, type QueryAnswer } from './query';
import type { AgentCommand, ParsedIntent, ParserSource, Plan, StagedState, TraceStep } from './types';
import { resolveSpokenReply } from './voiceReply';
import { assessSignal } from './noise';

/**
 * One turn of the conversation. This is the hand-off the app was missing: the transcript is
 * read together with the edit that is waiting for Confirm, so "sorry, make that 16" revises
 * that edit instead of being parsed as a command with no context.
 *
 * Pure with respect to app state: it takes the current state and returns what should happen.
 * It never writes to the workbook - only Confirm (commit.ts) does.
 */

export interface TurnInput {
  transcript: string;
  workbook: Workbook;
  /** Register date selected in the app (YYYY-MM-DD). */
  date: string;
  /** Dated attendance records for the open class. */
  history: AttendanceHistory;
  /** The edit waiting for Confirm, if any. */
  staged: StagedState | null;
  signal: SignalLevel | null;
  confidence: number | null;
  groqKey: string;
  groqModel: string;
  geminiKey?: string;
  online: boolean;
  smsLang: SmsLangSetting;
  now?: Date;
}

export type TurnOutcome =
  | { kind: 'noise'; trace: TraceStep[] }
  | { kind: 'command'; command: AgentCommand; trace: TraceStep[] }
  /** Read-only answer. Any pending edit is untouched. */
  | { kind: 'answer'; answer: QueryAnswer; source: ParserSource; trace: TraceStep[] }
  /** A preview to show: brand new, or the pending one with an addition / correction / answer applied. */
  | { kind: 'staged'; staged: StagedState; plan: Plan; at: Date; mode: 'new' | 'add' | 'correct' | 'answer'; trace: TraceStep[] }
  /** One question for the teacher. `staged` is the pending preview, kept as it is (null if there was none). */
  | { kind: 'question'; staged: StagedState | null; prompt: string; options: string[]; trace: TraceStep[] }
  /** Nothing could be applied; the pending preview is kept exactly as it is. */
  | { kind: 'kept'; reason: 'provider-failed' | 'conflict' | 'no-target'; title: string; message: string; trace: TraceStep[] }
  | { kind: 'empty'; source: ParserSource; notice: string | null; trace: TraceStep[] }
  | { kind: 'uptodate'; trace: TraceStep[] };

function hasChanges(plan: Plan): boolean {
  return (
    plan.mutations.length > 0 ||
    (plan.structural?.length ?? 0) > 0 ||
    plan.smsDrafts.length > 0 ||
    (plan.studentRemovals?.length ?? 0) > 0 ||
    plan.blockers > 0 ||
    plan.warnings.length > 0
  );
}

/** The pending edit, only if it belongs to the class and register date on screen. */
export function pendingInScope(staged: StagedState | null, classLabel: string, date: string): StagedState | null {
  if (!staged || !staged.scope) return null;
  return staged.scope.classLabel === classLabel && staged.scope.date === date ? staged : null;
}

/**
 * A short reply to the question the preview is waiting on ("Ravi Teja", "second one", "MDM").
 * Returns the updated preview, or null when the text is not an answer.
 */
export function answerOpenQuestion(staged: StagedState, plan: Plan, reply: string): StagedState | null {
  if (staged.question?.kind === 'value' && staged.question.value !== undefined) {
    const id = answerValueQuestion(reply, staged.question);
    if (id) return { ...staged, intent: applyRevision(staged.intent, id, staged.question.value), question: null, acknowledged: [] };
  }
  const fix = resolveSpokenReply(reply, plan);
  return fix ? { ...applyFix(staged, fix), question: staged.question?.kind === 'model' ? null : staged.question } : null;
}

export function buildTurnContext(staged: StagedState | null, plan: Plan | null, date: string, now: Date): ParserTurnContext {
  return {
    date,
    today: toISODate(now),
    pending: staged && plan ? summarizePending(staged, plan) : null,
    question: staged && plan ? openQuestionText(staged, plan) : null,
  };
}

export async function runTurn(input: TurnInput): Promise<TurnOutcome> {
  const now = input.now ?? new Date();
  const at = atDate(input.date, now);
  const transcript = input.transcript.trim();
  const classLabel = input.workbook.classLabel;
  const planOpts = { now: at, smsLang: input.smsLang, enteredAt: now };
  const pending = pendingInScope(input.staged, classLabel, input.date);
  const pendingPlan = pending ? buildPlan(pending, input.workbook, planOpts) : null;

  const stage = (staged: StagedState, mode: 'new' | 'add' | 'correct' | 'answer', trace: TraceStep[]): TurnOutcome => {
    const plan = buildPlan(staged, input.workbook, planOpts);
    if (!hasChanges(plan)) return { kind: 'uptodate', trace };
    return { kind: 'staged', staged, plan, at, mode, trace };
  };

  // 0. A short reply to the open question is answered on the spot, without re-parsing a command.
  if (pending && pendingPlan && assessSignal(transcript, input.signal, input.confidence).ok && !detectRegisterQuery(transcript, now)) {
    const answered = answerOpenQuestion(pending, pendingPlan, transcript);
    if (answered) {
      return stage(answered, 'answer', [{ id: 'parse', label: 'Reply to the open question', detail: `“${transcript}” answered it on this phone`, status: 'ok' }]);
    }
  }

  const result = await runPipeline({
    transcript,
    workbook: input.workbook,
    signal: input.signal,
    confidence: input.confidence,
    groqKey: input.groqKey,
    groqModel: input.groqModel,
    geminiKey: input.geminiKey,
    online: input.online,
    context: buildTurnContext(pending, pendingPlan, input.date, now),
    pendingIntent: pending?.intent ?? null,
    now,
  });

  if (result.kind === 'noise') return { kind: 'noise', trace: result.trace };
  if (result.kind === 'guidance') return { kind: 'kept', reason: 'no-target', title: 'Check the register', message: result.message, trace: result.trace };
  if (result.kind === 'command') return { kind: 'command', command: result.command, trace: result.trace };
  if (result.kind === 'query') {
    return { kind: 'answer', answer: answerRegisterQuery(result.query, input.history, input.workbook, now), source: result.source, trace: result.trace };
  }
  if (result.kind === 'clarify') {
    return {
      kind: 'question',
      staged: pending ? { ...pending, question: { kind: 'model', prompt: result.question } } : null,
      prompt: result.question,
      options: [],
      trace: result.trace,
    };
  }
  if (result.kind === 'unavailable') {
    return {
      kind: 'kept',
      reason: 'provider-failed',
      title: 'Your preview is unchanged',
      message: `The AI brain could not be used (${result.notice.replace(/ - used the offline parser instead\.$/, '')}), so I can't tell whether that changes the preview. Say it again in a moment, tap the value to fix it by hand, or say “confirm” or “cancel” first.`,
      trace: result.trace,
    };
  }
  if (result.kind === 'empty') return { kind: 'empty', source: result.source, notice: result.notice, trace: result.trace };

  const intent = result.intent;
  const turn = intent.turn ?? 'new';
  const base = { source: result.source, notice: result.notice };
  const followUp = (next: ParsedIntent): StagedState => ({
    ...pending!,
    ...base,
    transcript: `${pending!.transcript} → ${transcript}`,
    intent: next,
    question: null,
    // The command changed, so any "yes" given to its warnings must be given again.
    acknowledged: [],
  });

  if (turn === 'answer') {
    const answered = pending && pendingPlan ? answerOpenQuestion(pending, pendingPlan, intent.answer ?? transcript) : null;
    if (answered) return stage({ ...answered, ...base }, 'answer', result.trace);
    if (pending && pendingPlan) {
      const prompt = openQuestionText(pending, pendingPlan) ?? 'Please say that again.';
      return { kind: 'question', staged: pending, prompt, options: [], trace: result.trace };
    }
    return { kind: 'empty', source: result.source, notice: result.notice, trace: result.trace };
  }

  // "Make that 16": find the one pending number it can mean, or ask.
  if ((intent.reviseValue ?? null) !== null) {
    const value = intent.reviseValue as number;
    if (!pending) return { kind: 'empty', source: result.source, notice: 'Nothing is waiting to be corrected - say the whole command.', trace: result.trace };
    const targets = reviseTargets(pending.intent);
    if (targets.length === 0) {
      return { kind: 'kept', reason: 'no-target', title: 'Your preview is unchanged', message: `The preview has no number that ${value} could replace. Say the whole change, for example “Ravi Kumar 16”.`, trace: result.trace };
    }
    if (targets.length > 1) {
      const question = valueQuestion(value, targets);
      return { kind: 'question', staged: { ...pending, question }, prompt: question.prompt, options: targets.map((t) => t.label), trace: result.trace };
    }
    return stage(followUp(applyRevision(pending.intent, targets[0].id, value)), 'correct', result.trace);
  }

  if ((turn === 'add' || turn === 'correct') && pending) {
    const merged = mergeIntent(pending.intent, intent, turn);
    if (!merged.ok) return { kind: 'kept', reason: 'conflict', title: 'Your preview is unchanged', message: merged.reason, trace: result.trace };
    return stage(followUp(merged.intent), turn, result.trace);
  }

  // A fresh command (also "add" / "correct" with nothing pending: there is nothing to revise).
  const fresh: StagedState = {
    id: uid('stage'),
    transcript,
    intent: { ...intent, turn: undefined },
    ...base,
    resolutions: {},
    smsEdits: {},
    scope: { classLabel, date: input.date },
    question: null,
  };
  return stage(fresh, 'new', result.trace);
}

/**
 * The pending preview after a turn. Only a new preview, an applied follow-up, or a question
 * attached to the preview change it; a failure, a lookup or an unclear transcript never do.
 */
export function nextStaged(current: StagedState | null, outcome: TurnOutcome): StagedState | null {
  if (outcome.kind === 'staged') return outcome.staged;
  if (outcome.kind === 'question') return outcome.staged ?? current;
  if (outcome.kind === 'uptodate') return null;
  return current;
}
