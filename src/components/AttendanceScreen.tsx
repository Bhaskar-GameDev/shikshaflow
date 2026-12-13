import { useMemo, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { ArrowLeft, Check, CheckCheck, CircleDashed, Search, UserPlus, Utensils, X } from 'lucide-react';
import { draftRows, hasMealsTab, mealsRecorded, reviewDraft, type DraftRow } from '../lib/attendanceDraft';
import { emptyDraft } from '../lib/attendanceDraft';
import type { ShikshaStore } from '../store/useShikshaStore';

/**
 * Manual attendance. Taps only build a draft: nothing is written to the register until the
 * teacher reviews the whole class and presses "Save changes" once.
 */

type Filter = 'all' | 'absent' | 'unmarked';

const STATUS_TEXT = { Present: 'Present', Absent: 'Absent', '': 'Not marked' } as const;

function StatusIcon({ status }: { status: DraftRow['status'] }) {
  if (status === 'Present') return <Check size={14} aria-hidden />;
  if (status === 'Absent') return <X size={14} aria-hidden />;
  return <CircleDashed size={14} aria-hidden />;
}

export function AttendanceScreen({
  store,
  dateLabel,
  onBack,
  onOpenManage,
}: {
  store: ShikshaStore;
  /** The register date in words, e.g. "Today, Mon 30 Nov 2026". */
  dateLabel: string;
  onBack: () => void;
  onOpenManage: () => void;
}) {
  const { workbook, draft, draftChanges } = store;
  const rows = useMemo(() => draftRows(workbook, draft), [workbook, draft]);
  const present = rows.filter((r) => r.status === 'Present').length;
  const absent = rows.filter((r) => r.status === 'Absent').length;
  const unmarked = rows.length - present - absent;
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const cls = workbook.classLabel ? `Class ${workbook.classLabel}` : 'This class';

  const q = query.trim().toLowerCase();
  const shown = rows.filter(
    (r) => (filter === 'all' || (filter === 'absent' ? r.status === 'Absent' : r.status === '')) && (!q || r.name.toLowerCase().includes(q) || r.roll === q || r.roll.replace(/^0+/, '') === q),
  );

  if (rows.length === 0) {
    return (
      <div className="space-y-3">
        <BackBar onBack={onBack} title="Attendance" sub={`${cls} · ${dateLabel}`} />
        <section className="card p-6 text-center">
          <UserPlus size={36} className="mx-auto text-ink" aria-hidden />
          <h2 className="mt-3 text-lg font-bold text-slate-900">No students in this class yet</h2>
          <p className="mt-1 text-sm text-slate-600">Add the class list once. After that, attendance is one tap per absent child.</p>
          <button type="button" onClick={onOpenManage} className="btn-primary mx-auto mt-4 min-h-12 px-5">
            <UserPlus size={18} aria-hidden />
            Add students
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <BackBar onBack={onBack} title="Attendance" sub={`${cls} · ${dateLabel}`} />

      <section className="card p-3" aria-label="Attendance summary">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold" aria-live="polite">
          <span className="inline-flex items-center gap-1 text-confirm-dark">
            <Check size={16} aria-hidden /> {present} present
          </span>
          <span className="inline-flex items-center gap-1 text-danger-dark">
            <X size={16} aria-hidden /> {absent} absent
          </span>
          <span className="inline-flex items-center gap-1 text-slate-600">
            <CircleDashed size={16} aria-hidden /> {unmarked} not marked
          </span>
        </p>
        {unmarked > 0 ? (
          <>
            <p className="mt-2 text-sm text-slate-600">Tap Absent for each child who is not here, then mark the rest present.</p>
            <button type="button" onClick={store.draftRestPresent} className="btn-ghost mt-2 min-h-12 w-full border-2 border-ink text-ink">
              <CheckCheck size={20} aria-hidden />
              Mark the rest present ({unmarked})
            </button>
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-600">
            {draftChanges > 0 ? 'Everyone is marked. Review and save to write this to the register.' : 'Saved in the register. Tap a child to change their mark.'}
          </p>
        )}
      </section>

      <section className="card p-3" aria-label="Students">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find by name or roll number"
            aria-label="Find a student"
            className="h-12 w-full rounded-lg border-2 border-slate-300 pl-10 pr-3 text-base focus:border-ink"
          />
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 text-sm" role="tablist" aria-label="Show">
          {(
            [
              ['all', `All ${rows.length}`],
              ['absent', `Absent ${absent}`],
              ['unmarked', `Not marked ${unmarked}`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              onClick={() => setFilter(id)}
              className={`min-h-11 rounded-md px-1 font-semibold ${filter === id ? 'bg-white text-ink shadow-sm' : 'text-slate-600'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <ul className="mt-2 divide-y divide-slate-100">
          {shown.map((r) => (
            <li key={r.rowIndex} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="break-words text-base font-semibold leading-snug text-slate-900">{r.name}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
                  {r.detail && <span>{r.detail}</span>}
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${r.status === 'Present' ? 'text-confirm-dark' : r.status === 'Absent' ? 'text-danger-dark' : 'text-slate-500'}`}
                  >
                    <StatusIcon status={r.status} />
                    {STATUS_TEXT[r.status]}
                  </span>
                  {r.changed && <span className="rounded bg-warn-soft px-1.5 py-0.5 font-bold text-amber-900">Not saved yet</span>}
                </p>
              </div>
              <div className="flex shrink-0 gap-1.5" role="group" aria-label={`${r.name}${r.detail ? `, ${r.detail}` : ''}: ${STATUS_TEXT[r.status]}`}>
                {r.status !== '' && (
                  <button type="button" className="min-h-11 px-1 text-xs font-semibold text-slate-600 underline hover:text-ink" onClick={() => store.tapAttendance(r.rowIndex, '')} aria-label={`Clear mark for ${r.name}`}>
                    Clear mark
                  </button>
                )}
                <MarkButton label="Present" active={r.status === 'Present'} tone="present" onClick={() => store.tapAttendance(r.rowIndex, 'Present')} />
                <MarkButton label="Absent" active={r.status === 'Absent'} tone="absent" onClick={() => store.tapAttendance(r.rowIndex, 'Absent')} />
              </div>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="py-6 text-center text-sm text-slate-500">
              {q ? `No student matches “${query}”.` : filter === 'absent' ? 'Nobody is marked absent.' : 'Everyone is marked.'}
            </li>
          )}
        </ul>
      </section>

      {/* Stays in reach on a long roster. */}
      {draftChanges > 0 && (
        <div className="sticky bottom-0 z-10 -mx-3 border-t border-slate-200 bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_12px_rgba(0,0,0,0.08)] sm:-mx-4 sm:px-4">
          <p className="mb-2 text-sm font-semibold text-slate-800" role="status">
            {draftChanges} change{draftChanges === 1 ? '' : 's'} not saved yet
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={store.discardDraft} className="btn-ghost min-h-12">
              Discard
            </button>
            <button type="button" onClick={() => setReviewing(true)} className="btn-primary min-h-12 flex-1 text-base">
              Review changes
            </button>
          </div>
        </div>
      )}

      {reviewing && draft && (
        <ReviewDialog
          store={store}
          cls={cls}
          dateLabel={dateLabel}
          onClose={() => setReviewing(false)}
          onSaved={() => {
            setReviewing(false);
            onBack();
          }}
        />
      )}
    </div>
  );
}

function BackBar({ onBack, title, sub }: { onBack: () => void; title: string; sub: string }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={onBack} className="btn-ghost min-h-11 shrink-0 px-3">
        <ArrowLeft size={18} aria-hidden />
        Home
      </button>
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight text-slate-900">{title}</h2>
        <p className="text-sm text-slate-600">{sub}</p>
      </div>
    </div>
  );
}

function MarkButton({ label, active, tone, onClick }: { label: 'Present' | 'Absent'; active: boolean; tone: 'present' | 'absent'; onClick: () => void }) {
  const on = tone === 'present' ? 'border-confirm bg-confirm text-white' : 'border-danger bg-danger text-white';
  const off = tone === 'present' ? 'border-slate-300 bg-white text-slate-700 hover:border-confirm' : 'border-slate-300 bg-white text-slate-700 hover:border-danger';
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={`Mark ${label.toLowerCase()}`}
      onClick={onClick}
      className={`flex h-12 w-12 flex-col items-center justify-center rounded-lg border-2 text-[11px] font-bold leading-none transition-colors ${active ? on : off}`}
    >
      {tone === 'present' ? <Check size={18} aria-hidden /> : <X size={18} aria-hidden />}
      <span className="mt-0.5" aria-hidden>
        {label}
      </span>
    </button>
  );
}

function ReviewDialog({ store, cls, dateLabel, onClose, onSaved }: { store: ShikshaStore; cls: string; dateLabel: string; onClose: () => void; onSaved: () => void }) {
  const { workbook, attendanceDate } = store;
  const review = useMemo(() => reviewDraft(workbook, store.draft ?? emptyDraft(workbook.classLabel, attendanceDate)), [workbook, store.draft, attendanceDate]);
  const recorded = mealsRecorded(workbook, attendanceDate);
  const mealsTab = hasMealsTab(workbook);
  const [meals, setMeals] = useState<string>(recorded !== null ? String(recorded) : '');
  const mealsNum = meals.trim() === '' ? null : Number(meals);
  const mealsBad = mealsNum !== null && (!Number.isInteger(mealsNum) || mealsNum < 0 || mealsNum > review.roster);
  const mealsToSave = mealsNum !== null && !mealsBad && mealsNum !== recorded ? mealsNum : null;

  const dialogRef = useModalFocus<HTMLDivElement>(true, onClose);

  const person = (r: DraftRow): string => `${r.name}${r.detail ? ` (${r.detail})` : ''}`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="att-review-title"
        className="flex max-h-[94dvh] w-full max-w-lg animate-slideUp flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 border-b border-slate-200 px-4 py-3">
          <h2 id="att-review-title" className="text-lg font-bold text-slate-900">
            Review attendance
          </h2>
          <p className="text-sm font-semibold text-slate-700">
            {cls} · {dateLabel}
          </p>
          <p className="text-xs text-slate-500">Nothing is saved until you press Save changes.</p>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
          <section aria-label="Absent">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-danger-dark">
              <X size={16} aria-hidden /> Absent ({review.absent.length})
            </h3>
            {review.absent.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600">Nobody is marked absent.</p>
            ) : (
              <ul className="mt-1 space-y-0.5 text-sm text-slate-800">
                {review.absent.map((r) => (
                  <li key={r.rowIndex}>{person(r)}</li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Present">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-confirm-dark">
              <Check size={16} aria-hidden /> Present ({review.present} of {review.roster})
            </h3>
            {review.newlyPresent.length > 0 && (
              <details className="mt-1 rounded-lg border border-slate-200">
                <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-700">
                  {review.newlyPresent.length} student{review.newlyPresent.length === 1 ? '' : 's'} will be marked present - see names
                </summary>
                <ul className="max-h-48 space-y-0.5 overflow-y-auto px-3 pb-2 text-sm text-slate-700">
                  {review.newlyPresent.map((r) => (
                    <li key={r.rowIndex}>{person(r)}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          {review.corrected.length > 0 && (
            <section aria-label="Changes to saved marks">
              <h3 className="text-sm font-bold text-slate-800">Changes to marks already saved ({review.corrected.length})</h3>
              <ul className="mt-1 space-y-0.5 text-sm text-slate-800">
                {review.corrected.map((r) => (
                  <li key={r.rowIndex}>
                    {person(r)}: {r.saved} → <strong>{STATUS_TEXT[r.status]}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {review.unmarked.length > 0 && (
            <p className="rounded-lg border-2 border-warn bg-warn-soft p-2.5 text-sm text-amber-900" role="status">
              <strong>{review.unmarked.length} not marked:</strong> {review.unmarked.slice(0, 6).map((r) => r.name).join(', ')}
              {review.unmarked.length > 6 ? ` and ${review.unmarked.length - 6} more` : ''}. You can save now and finish later.
            </p>
          )}

          {mealsTab && (
            <section aria-label="Meals served" className="rounded-lg border border-slate-200 p-3">
              <label htmlFor="review-meals" className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                <Utensils size={16} aria-hidden /> Meals served <span className="font-normal text-slate-500">(optional)</span>
              </label>
              <p className="text-xs text-slate-500">{recorded !== null ? `Already recorded: ${recorded}. Change it here if needed.` : 'Not entered yet. Leave empty to enter it later.'}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  id="review-meals"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={review.roster}
                  value={meals}
                  onChange={(e) => setMeals(e.target.value)}
                  placeholder="-"
                  className="h-12 w-24 rounded-lg border-2 border-slate-300 px-3 text-lg font-bold focus:border-ink"
                />
                {recorded === null && meals.trim() === '' && (
                  <button type="button" onClick={() => setMeals(String(review.present))} className="chip border-slate-300 bg-white text-slate-700">
                    Use {review.present} (present)
                  </button>
                )}
              </div>
              {mealsBad && <p className="mt-1 text-xs font-semibold text-danger">Enter a whole number from 0 to {review.roster}.</p>}
            </section>
          )}
        </div>

        <footer className="shrink-0 space-y-2 border-t border-slate-200 bg-slate-50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={mealsBad}
            onClick={() => {
              if (store.saveAttendanceDraft(mealsToSave)) onSaved();
              else onClose();
            }}
            className="btn-primary min-h-14 w-full text-base"
          >
            <Check size={20} aria-hidden />
            Save changes
          </button>
          <button type="button" onClick={onClose} className="btn-ghost min-h-12 w-full">
            Cancel - keep editing
          </button>
        </footer>
      </div>
    </div>
  );
}
