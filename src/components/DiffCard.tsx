import { useState } from 'react';
import { ArrowRight, Check, ChevronDown, CircleHelp, Pencil, Columns3, Info, MessageSquareText, Phone, Sparkles, TriangleAlert, UserCheck, UserMinus, UserX, Utensils, X } from 'lucide-react';
import { SKIP, describeUnchanged, type Ambiguity, type Mutation, type Plan, type PlanFix, type PlanWarning, type SmsDraft, type SmsEdit, type StagedState, type TraceStep } from '../agent';
import { LANG_LABEL, type CellValue, type Lang } from '../types';

interface DiffCardProps {
  staged: StagedState;
  plan: Plan;
  onFix: (fix: PlanFix) => void;
  onSmsEdit: (key: string, edit: SmsEdit) => void;
  onConfirm: () => void;
  onDiscard: () => void;
  /** Multi-grade: blockers and changes in the other classes confirmed with this card. */
  extraBlockers?: number;
  extraChanges?: boolean;
  /** Answers a "which value?" question; null keeps the preview as it is. */
  onAnswerQuestion?: (optionId: string | null) => void;
  /** Pipeline trace of the turn that produced this preview. */
  trace?: TraceStep[];
  /** "Class 6A · Today, Mon 30 Nov 2026": where these changes will be saved. */
  dateLabel?: string;
  /** Earlier-day mode: the whole card turns amber so the teacher can't miss it. */
  viewingPast?: boolean;
  /** Puts what was said back in the typing box so it can be corrected. */
  onEditTranscript?: () => void;
}

/** One preview line: name on the left, struck-through old value → new-value pill on the right. */
function Row({ label, oldV, newV, danger }: { label: React.ReactNode; oldV: string | null; newV: string; danger?: boolean }) {
  return (
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-base font-semibold text-ink-deep">
      <span className="min-w-0">{label}</span>
      <span className="flex shrink-0 items-center gap-1.5 text-[15px]">
        {oldV !== null && (
          <>
            <span className="font-medium text-ink-mid line-through">{oldV}</span>
            <ArrowRight size={14} className="shrink-0 text-ink-mid" aria-label="becomes" />
          </>
        )}
        <span className={`rounded-md px-2 py-0.5 font-bold ${danger ? 'bg-danger-soft text-danger' : 'bg-ink-soft text-ink-deep'}`}>{newV}</span>
      </span>
    </div>
  );
}

/** One ruled group inside the preview card: a quiet label line, then the rows. */
function Group({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-rule px-3.5 py-2.5">
      <h4 className="flex items-baseline justify-between gap-2 text-sm font-semibold text-ink-mid">
        {title}
        {aside && <span className="shrink-0">{aside}</span>}
      </h4>
      <div className="mt-0.5">{children}</div>
    </section>
  );
}

function showOld(v: CellValue): string {
  return v === null || v === '' ? 'Empty' : String(v);
}

/**
 * The review in plain words, grouped the way a teacher thinks about it: attendance, meals,
 * then anything else. Cell-level detail stays available underneath.
 */
function PlainSummary({ plan }: { plan: Plan }) {
  const { stats } = plan;
  const attSheet = stats.attendance ? plan.mutations.find((m) => /^(present|absent|p|a)$/i.test(String(m.newValue ?? '')))?.sheet : undefined;
  const mealCell = stats.mdm !== null ? plan.mutations.find((m) => /mdm|meal/i.test(m.column) && m.newValue === stats.mdm) : undefined;
  const others = plan.mutations.filter((m) => m.sheet !== attSheet && m.sheet !== mealCell?.sheet && !m.derived);
  const bySheet = new Map<string, Mutation[]>();
  for (const m of others) bySheet.set(m.sheet, [...(bySheet.get(m.sheet) ?? []), m]);
  const fresh = plan.warnings.find((w) => w.id === 'fresh-day');
  const absentRows = attSheet ? plan.mutations.filter((m) => m.sheet === attSheet && /^(absent|a)$/i.test(String(m.newValue ?? ''))) : [];
  if (!stats.attendance && !mealCell && others.length === 0) return null;
  return (
    <>
      {stats.attendance && (
        <Group title="Attendance" aside={`${stats.absent} absent`}>
          {absentRows.slice(0, 8).map((m) => (
            <Row key={m.id} label={m.rowLabel} oldV={showOld(m.oldValue)} newV={String(m.newValue)} danger />
          ))}
          {absentRows.length > 8 && <p className="pb-0.5 text-sm text-ink-mid">and {absentRows.length - 8} more - see all changes below.</p>}
          {absentRows.length === 0 && stats.absent > 0 && <p className="pb-0.5 text-sm text-ink-mid">Absent ({stats.absent}): waiting for your answer below.</p>}
          <p className="pb-0.5 text-sm text-ink-mid">
            {fresh
              ? `The other ${stats.present} are marked present. Only the students you named are absent.`
              : `Present: ${stats.present} of ${stats.roster}.`}
          </p>
        </Group>
      )}
      {mealCell && (
        <Group title="Mid-day meals">
          <Row label="Meals served" oldV={showOld(mealCell.oldValue)} newV={String(mealCell.newValue)} />
        </Group>
      )}
      {[...bySheet.entries()].map(([sheet, list]) => (
        <Group key={sheet} title={sheet.replace(/_/g, ' ')}>
          {list.slice(0, 6).map((m) => (
            <Row
              key={m.id}
              label={
                <>
                  {m.rowLabel} <span className="font-medium text-ink-mid">· {m.column.replace(/_/g, ' ')}</span>
                </>
              }
              oldV={showOld(m.oldValue)}
              newV={show(m.newValue)}
              danger={m.flag === 'range'}
            />
          ))}
          {list.length > 6 && <p className="pb-0.5 text-sm text-ink-mid">and {list.length - 6} more - see all changes below.</p>}
        </Group>
      ))}
    </>
  );
}

/** The agent's own trace, in plain words: which parser handled the turn and what went wrong, if anything. */
export function TraceList({ steps }: { steps: TraceStep[] }) {
  if (steps.length === 0) return null;
  return (
    <ol className="space-y-1" aria-label="How this was handled">
      {steps.map((t, i) => (
        <li key={`${t.id}-${i}`} className="flex items-start gap-2 text-xs text-slate-600">
          <span
            className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${t.status === 'ok' ? 'bg-confirm' : t.status === 'warn' ? 'bg-warn' : 'bg-danger'}`}
            aria-hidden
          />
          <span>
            <span className="font-semibold text-slate-800">{t.label}</span>
            <span className="sr-only"> ({t.status === 'ok' ? 'ok' : t.status === 'warn' ? 'warning' : 'failed'})</span> · {t.detail}
          </span>
        </li>
      ))}
    </ol>
  );
}

function show(v: CellValue): string {
  return v === null || v === '' ? '(empty)' : String(v);
}

export function AmbiguityBlock({ item, onFix }: { item: Ambiguity; onFix: (fix: PlanFix) => void }) {
  return (
    <div className="rounded-xl bg-warn-soft p-3 ring-2 ring-inset ring-warn" role="group" aria-label={`Choose which ${item.spoken}`}>
      <p className="flex items-start gap-2 text-sm font-bold text-warn-dark">
        <CircleHelp size={18} className="mt-0.5 shrink-0" aria-hidden />
        {item.reason === 'multiple'
          ? `Which “${item.spoken}”? ${item.candidates.length} students match.`
          : `No exact match for “${item.spoken}”. Did you mean:`}
      </p>
      <p className="mt-1 pl-6 text-xs text-warn-dark/80">Needed for: {item.contexts.join(' · ')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {item.candidates.map((c) => (
          <button
            key={c.key}
            type="button"
            className="chip border-ink bg-white text-ink hover:bg-ink-soft"
            onClick={() => onFix({ type: 'resolveName', key: item.key, choice: c.key })}
          >
            {c.label}
          </button>
        ))}
        <button
          type="button"
          className="chip border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
          onClick={() => onFix({ type: 'resolveName', key: item.key, choice: SKIP })}
        >
          Skip
        </button>
      </div>
    </div>
  );
}

function CustomMark({ entryIndex, max, onFix }: { entryIndex: number; max: number; onFix: (fix: PlanFix) => void }) {
  const [value, setValue] = useState('');
  const n = Number(value);
  const valid = value.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= max;
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onFix({ type: 'setMark', entryIndex, value: n });
      }}
    >
      <label className="sr-only" htmlFor={`mark-${entryIndex}`}>
        Correct mark, 0 to {max}
      </label>
      <input
        id={`mark-${entryIndex}`}
        type="number"
        inputMode="decimal"
        min={0}
        max={max}
        step="0.5"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={`0-${max}`}
        className="h-12 w-24 rounded-lg border-2 border-warn bg-white px-3 text-sm font-semibold"
      />
      <button type="submit" disabled={!valid} className="btn-ghost">
        Set mark
      </button>
    </form>
  );
}

export function WarningBlock({ warning, onFix }: { warning: PlanWarning; onFix: (fix: PlanFix) => void }) {
  const styles =
    warning.tone === 'amber'
      ? 'bg-warn-soft text-warn-dark ring-2 ring-inset ring-warn'
      : warning.tone === 'red'
        ? 'bg-danger-soft text-danger ring-2 ring-inset ring-danger'
        : 'bg-canvas text-ink-mid ring-1 ring-inset ring-rule';
  const Icon = warning.tone === 'info' ? Info : TriangleAlert;
  return (
    <div className={`rounded-xl p-3 ${styles}`} role={warning.tone === 'info' ? undefined : 'alert'}>
      <p className="flex items-start gap-2 text-sm font-bold">
        <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
        {warning.title}
      </p>
      <p className="mt-1 pl-6 text-sm">{warning.message}</p>
      {(warning.fixes.length > 0 || warning.customMark) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
          {warning.fixes.map((f, i) => (
            <button
              key={f.label}
              type="button"
              className={i === 0 ? (warning.tone === 'red' ? 'btn-danger-outline' : 'btn-amber') : 'btn-ghost'}
              onClick={() => onFix(f.fix)}
            >
              {f.label}
            </button>
          ))}
          {warning.customMark && <CustomMark {...warning.customMark} onFix={onFix} />}
        </div>
      )}
    </div>
  );
}

function DiffLine({ m }: { m: Mutation }) {
  const flagged = m.flag === 'range';
  return (
    <li className={`rounded-md px-2 py-1.5 ${flagged ? 'bg-warn-soft ring-1 ring-warn' : m.derived ? '' : 'bg-slate-50'}`}>
      <p
        className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[13px] leading-relaxed ${
          m.derived ? 'text-slate-500' : 'text-slate-800'
        }`}
      >
        <span className="whitespace-nowrap">
          <span className="font-semibold text-ink">[{m.sheet}]</span> {m.rowLabel}
        </span>
        {m.isNewRow && <span className="rounded bg-ink-soft px-1 text-[11px] font-bold text-ink">new row</span>}
        <ArrowRight size={12} className="shrink-0" aria-label="to" />
        <span className="font-semibold">{m.column}:</span>
        <span className={m.oldValue === null || m.oldValue === '' ? 'text-slate-600' : 'text-danger line-through decoration-2'}>
          {show(m.oldValue)}
        </span>
        <ArrowRight size={12} className="shrink-0" aria-label="becomes" />
        <span className={`font-bold ${flagged ? 'text-warn-dark' : 'text-confirm-dark'}`}>{show(m.newValue)}</span>
        {m.derived && <span className="rounded bg-slate-200 px-1 text-[11px] font-semibold text-slate-600">auto</span>}
        {flagged && <span className="whitespace-nowrap rounded bg-warn px-1 text-[11px] font-bold text-white">out of range</span>}
      </p>
      {m.note && <p className="mt-0.5 text-xs italic text-slate-500">{m.note}</p>}
    </li>
  );
}

function SmsDraftBlock({ draft, onEdit }: { draft: SmsDraft; onEdit: (edit: SmsEdit) => void }) {
  const langs: Lang[] = ['hi', 'te', 'en'];
  return (
    <div className="rounded-xl border border-rule p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-bold text-slate-800">
          To parent of {draft.studentName}
          <span className="ml-2 inline-flex items-center gap-1 font-mono text-xs font-medium text-slate-500">
            <Phone size={12} aria-hidden />
            {draft.phone}
          </span>
        </p>
        <button
          type="button"
          onClick={() => onEdit({ removed: true })}
          className="-mr-2 -mt-2 inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <X size={18} aria-hidden />
          <span className="sr-only">Remove this SMS</span>
        </button>
      </div>
      <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label="SMS language">
        {langs.map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={draft.lang === l}
            onClick={() => onEdit({ lang: l })}
            className={`inline-flex min-h-12 items-center rounded-lg border px-4 text-sm font-semibold ${
              draft.lang === l ? 'border-ink bg-ink text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {LANG_LABEL[l]}
          </button>
        ))}
      </div>
      <label className="sr-only" htmlFor={`sms-${draft.key}`}>
        SMS text for parent of {draft.studentName}
      </label>
      <textarea
        id={`sms-${draft.key}`}
        value={draft.text}
        onChange={(e) => onEdit({ text: e.target.value })}
        rows={3}
        lang={draft.lang}
        className="mt-2 w-full rounded-lg border border-slate-300 p-2 text-sm leading-relaxed"
      />
      <p className="mt-1 text-xs text-slate-500">{draft.text.length} characters · editable before you confirm</p>
    </div>
  );
}

function Tile({ icon, value, label, tone }: { icon: React.ReactNode; value: string; label: string; tone: string }) {
  return (
    <div className={`flex flex-col items-center justify-center rounded-xl px-2 py-3 text-center ${tone}`}>
      <span aria-hidden>{icon}</span>
      <span className="mt-1 text-2xl font-extrabold tabular-nums leading-none">{value}</span>
      <span className="mt-1 text-[11px] font-bold uppercase tracking-wide opacity-80">{label}</span>
    </div>
  );
}

/** The big-number summary a teacher can verify in two seconds. */
export function StatTiles({ plan }: { plan: Plan }) {
  const { stats } = plan;
  if (!stats.attendance && stats.mdm === null && plan.smsDrafts.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-4 gap-2">
        {stats.attendance && (
          <>
            <Tile icon={<UserCheck size={20} />} value={`${stats.present}`} label={`of ${stats.roster}`} tone="bg-confirm-soft text-confirm-dark" />
            <Tile icon={<UserX size={20} />} value={`${stats.absent}`} label="absent" tone="bg-danger-soft text-red-800" />
          </>
        )}
        {stats.mdm !== null && <Tile icon={<Utensils size={20} />} value={`${stats.mdm}`} label="meals" tone="bg-warn-soft text-amber-900" />}
        {plan.smsDrafts.length > 0 && (
          <Tile icon={<MessageSquareText size={20} />} value={`${plan.smsDrafts.length}`} label="parent msg" tone="bg-ink-soft text-ink" />
        )}
      </div>
      {stats.attendance && stats.absentNames.length > 0 && (
        <p className="text-sm text-slate-700">
          <span className="font-bold text-red-800">Absent:</span> {stats.absentNames.join(', ')}
        </p>
      )}
    </div>
  );
}

/**
 * The Pending Diff Confirmation Card: every staged cell as
 * `[Tab] Row -> Column: Old -> New`, plus anything the teacher must resolve.
 * The sheet is not touched until Confirm & Update Sheet is pressed.
 */
export function DiffCard({ staged, plan, onFix, onSmsEdit, onConfirm, onDiscard, extraBlockers = 0, extraChanges = false, onAnswerQuestion, trace = [], dateLabel, viewingPast = false, onEditTranscript }: DiffCardProps) {
  const groups = new Map<string, Mutation[]>();
  for (const m of plan.mutations) groups.set(m.sheet, [...(groups.get(m.sheet) ?? []), m]);
  const cells = plan.mutations.length;
  const removals = plan.studentRemovals ?? [];
  const structural = plan.structural ?? [];
  const nothing = cells === 0 && structural.length === 0 && plan.smsDrafts.length === 0 && removals.length === 0 && !extraChanges;
  const question = staged.question ?? null;
  const totalBlockers = plan.blockers + extraBlockers + (question ? 1 : 0);
  const blocked = totalBlockers > 0;
  const attention = plan.warnings.filter((w) => w.tone !== 'info');
  const infos = plan.warnings.filter((w) => w.tone === 'info' && !(w.id === 'fresh-day' && plan.stats.attendance));
  const aiUnavailable = staged.source === 'local' && !!staged.notice;
  const sourceLabel =
    staged.source === 'gemini'
      ? 'Gemini'
      : staged.source === 'groq'
        ? 'Groq'
        : aiUnavailable
          ? 'On this phone · AI unavailable'
          : 'On this phone';
  const unchangedNote = describeUnchanged(plan);

  return (
    <section
      className={`animate-slideUp overflow-hidden rounded-2xl border-[2.5px] border-dashed bg-white ${viewingPast ? 'border-warn-dark' : 'border-ink'}`}
      aria-label="Pending diff confirmation"
    >
      {/* Dashed border and this strip read as pencil: nothing is in ink yet. */}
      <header className={`flex flex-wrap items-center gap-2 px-3.5 py-2.5 ${viewingPast ? 'bg-warn text-ink-deep' : 'bg-ink-soft text-ink'}`}>
        <Pencil size={18} className="shrink-0" aria-hidden />
        <h3 className="text-base font-bold leading-tight">Not saved yet</h3>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
            aiUnavailable
              ? 'bg-warn-soft text-warn-dark ring-1 ring-inset ring-warn'
              : viewingPast
                ? 'bg-white/75 text-ink-deep'
                : 'bg-white text-ink'
          }`}
          title={staged.notice ?? undefined}
        >
          {sourceLabel}
        </span>
        <span className="ml-auto shrink-0 text-sm font-semibold">
          {blocked ? `${totalBlockers} to check` : `${cells} cell${cells === 1 ? '' : 's'}`}
        </span>
      </header>

      <div className="flex items-start gap-2 px-3.5 py-2.5">
        <p className="min-w-0 flex-1 text-sm text-ink-mid">
          <span className="font-semibold">You said: </span>“{staged.transcript}”
          {dateLabel && <span className="mt-0.5 block text-xs">Saving to {dateLabel}</span>}
        </p>
        {onEditTranscript && (
          <button type="button" onClick={onEditTranscript} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-bold text-ink hover:bg-ink-soft">
            <Pencil size={14} aria-hidden />
            Edit
          </button>
        )}
      </div>

      <PlainSummary plan={plan} />

      <div className="space-y-3 border-t border-rule px-3.5 py-3">
        {question && (
          <div className="rounded-xl bg-warn-soft p-3 ring-2 ring-inset ring-warn" role="group" aria-label="Question">
            <p className="flex items-start gap-2 text-sm font-bold text-warn-dark">
              <CircleHelp size={18} className="mt-0.5 shrink-0" aria-hidden />
              {question.prompt}
            </p>
            <p className="mt-1 pl-6 text-xs text-warn-dark/80">Nothing below has changed yet. Tap one, or just say it.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {(question.options ?? []).map((o) => (
                <button key={o.id} type="button" className="chip border-ink bg-white text-ink hover:bg-ink-soft" onClick={() => onAnswerQuestion?.(o.id)}>
                  {o.label}
                </button>
              ))}
              <button type="button" className="chip border-slate-300 bg-white text-slate-600 hover:bg-slate-100" onClick={() => onAnswerQuestion?.(null)}>
                Leave it as it is
              </button>
            </div>
          </div>
        )}
        {plan.ambiguities.map((a) => (
          <AmbiguityBlock key={a.key} item={a} onFix={onFix} />
        ))}
        {attention.map((w) => (
          <WarningBlock key={w.id} warning={w} onFix={onFix} />
        ))}

        {structural.length > 0 && (
          <div className="rounded-lg border-2 border-ink/30 bg-ink-soft/40 p-3">
            <p className="flex items-center gap-2 text-sm font-bold text-ink">
              <Columns3 size={18} className="shrink-0" aria-hidden />
              Register change{structural.length === 1 ? '' : 's'}
            </p>
            <ul className="mt-2 space-y-1.5">
              {structural.map((c, i) => (
                <li
                  key={i}
                  className={`rounded border bg-white px-2.5 py-1.5 text-sm font-medium ${c.op === 'removeColumn' ? 'border-danger/40 text-red-900' : 'border-slate-200 text-slate-800'}`}
                >
                  {c.label}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-slate-600">Undo puts the tab back exactly as it was.</p>
          </div>
        )}

        {removals.length > 0 && (
          <div className="rounded-lg border-2 border-danger bg-danger-soft p-3">
            <p className="flex items-center gap-2 text-sm font-bold text-red-900">
              <UserMinus size={18} className="shrink-0" aria-hidden />
              Student Removal{removals.length === 1 ? '' : 's'} · {removals.length} student{removals.length === 1 ? '' : 's'}
            </p>
            <ul className="mt-2 space-y-1.5 text-xs text-red-950 font-medium">
              {removals.map((rem, idx) => (
                <li
                  key={idx}
                  className="flex items-center justify-between rounded border border-red-200 bg-white/80 px-2.5 py-1.5"
                >
                  <span>
                    <strong className="font-bold text-red-900">{rem.name}</strong> {rem.roll ? `· Roll ${rem.roll}` : ''}
                  </span>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-red-700">Will be removed</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-red-800">
              Will remove rows from Attendance and Marks registers upon confirmation. Can be restored anytime with Undo.
            </p>
          </div>
        )}

        {cells > 0 && (
          <details className="group rounded-xl border border-rule bg-white" open={cells <= 4}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold text-slate-700">
              All changes in the register ({cells})
              <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="space-y-2 px-2 pb-2">
              {staged.notice && (
                <p className="flex items-start gap-2 rounded-lg bg-slate-100 p-2 text-xs text-slate-700">
                  <Info size={14} className="mt-0.5 shrink-0" aria-hidden />
                  {staged.notice}
                </p>
              )}
              {[...groups.entries()].map(([sheet, list]) => (
                <ul key={sheet} className="space-y-1" aria-label={`Changes in ${sheet}`}>
                  {list.map((m) => (
                    <DiffLine key={m.id} m={m} />
                  ))}
                </ul>
              ))}
            </div>
          </details>
        )}

        {plan.smsDrafts.length > 0 && (
          <div>
            <p className="label mb-1.5 flex items-center gap-1.5">
              <MessageSquareText size={14} aria-hidden />
              Parent message draft{plan.smsDrafts.length === 1 ? '' : 's'} · not sent until you send {plan.smsDrafts.length === 1 ? 'it' : 'them'} from your phone
            </p>
            <div className="space-y-2">
              {plan.smsDrafts.map((d) => (
                <SmsDraftBlock key={d.key} draft={d} onEdit={(edit) => onSmsEdit(d.key, edit)} />
              ))}
            </div>
          </div>
        )}

        {infos.map((w) => (
          <WarningBlock key={w.id} warning={w} onFix={onFix} />
        ))}

        <details className="rounded-xl border border-rule bg-white">
          <summary className="flex min-h-11 cursor-pointer list-none items-center px-3 py-2 text-xs font-semibold text-slate-600">Details for troubleshooting</summary>
          <div className="space-y-2 px-3 pb-2">
            <p className="flex items-start gap-1.5 text-xs text-slate-600">
              <Sparkles size={13} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                {staged.source === 'gemini'
                  ? 'Understood by Gemini (online)'
                  : staged.source === 'groq'
                    ? 'Understood by Groq (online)'
                    : staged.notice
                      ? `Understood on this phone · ${staged.notice}`
                      : 'Understood on this phone'}
              </span>
            </p>
            <TraceList steps={trace} />
          </div>
        </details>

        {nothing && !blocked && (
          <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-600">
            {unchangedNote ? `${unchangedNote} Nothing to write to the sheet for this command.` : 'Nothing to write to the sheet for this command.'}
          </p>
        )}
      </div>

      <footer className={`border-t border-rule p-3.5 ${viewingPast ? 'bg-warn-soft' : 'bg-canvas'}`}>
        {blocked && (
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-warn-dark" role="status">
            <TriangleAlert size={16} aria-hidden />
            {totalBlockers === 1 ? 'Answer the question above to save.' : `Answer the ${totalBlockers} questions above to save.`}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={onConfirm}
            disabled={blocked || nothing}
            className={`${viewingPast ? 'btn-amber' : 'btn-primary'} min-h-14 flex-1 text-base`}
          >
            <Check size={20} aria-hidden />
            {viewingPast ? 'Save to this earlier day' : 'Save to register'}
          </button>
          <button type="button" onClick={onDiscard} className="btn-ghost min-h-14">
            <X size={18} aria-hidden />
            Don’t save
          </button>
        </div>
        {!blocked && !nothing && (
          <p className="mt-2 text-center text-xs text-ink-mid">
            You can also say <span className="font-semibold">“confirm”</span> or <span className="font-semibold">“cancel”</span>.
          </p>
        )}
      </footer>
    </section>
  );
}
