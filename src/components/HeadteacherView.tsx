import { useMemo } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { Check, ChevronRight, School, TriangleAlert, Utensils, Volume2, X } from 'lucide-react';
import { toDisplayDate, toISODate } from '../lib/dates';
import { spokenSchool } from '../lib/phrases';
import { schoolTotals, summarizeClass } from '../lib/school';
import { loadAttendanceHistory, loadClassWorkbook, loadReadingChecks } from '../store/storage';
import { historyByName } from '../lib/studentHistory';
import type { ShikshaStore } from '../store/useShikshaStore';

/** Every class on one screen: who's in, meals served, whose roll call is missing, which children need follow-up. */
export function HeadteacherView({ store, open, onClose }: { store: ShikshaStore; open: boolean; onClose: () => void }) {
  const today = toISODate(new Date());
  const summaries = useMemo(() => {
    if (!open) return [];
    return store.classList.map(({ label }) => {
      // The open class comes from live state (it may have unsaved-to-storage edits); others from storage.
      const active = label === store.activeClassLabel;
      const wb = active ? store.workbook : loadClassWorkbook(label);
      if (!wb) return null;
      return summarizeClass(
        label,
        wb,
        active ? store.attendanceHistory : historyByName(loadAttendanceHistory(label), wb),
        active ? store.readingChecks : loadReadingChecks(label),
        today,
      );
    }).filter((s): s is NonNullable<typeof s> => s !== null);
  }, [open, store.classList, store.activeClassLabel, store.workbook, store.attendanceHistory, store.readingChecks, today]);
  const totals = schoolTotals(summaries);
  /** Latest commit today per class, for "Marked by Lakshmi Ma'am · 09:12". */
  const markedByClass = useMemo(() => {
    const latest = new Map<string, string>();
    for (const x of store.syncLog) {
      if (x.kind !== 'commit' || !x.at.startsWith(today)) continue;
      // The log is newest first, so the first entry naming a class is the one to show.
      for (const label of (x.classLabel ?? '').split(', ')) {
        if (label && !latest.has(label)) latest.set(label, `${x.by ? `${x.by} · ` : ''}${x.at.slice(11, 16)}`);
      }
    }
    return latest;
  }, [store.syncLog, today]);
  const markedBy = (label: string): string | null => markedByClass.get(label) ?? null;

  const dialogRef = useModalFocus<HTMLDivElement>(open, onClose);
  if (!open) return null;

  const rate = totals.present + totals.absent > 0 ? Math.round((totals.present / (totals.present + totals.absent)) * 100) : null;
  const openClass = (label: string): void => {
    if (label !== store.activeClassLabel) store.switchClass(label);
    onClose();
  };
  /** What the headteacher can act on right now, class by class. */
  const actions = summaries.flatMap((c) => {
    const unmarked = c.roster - c.present - c.absent;
    const list: { key: string; label: string; text: string; icon: 'att' | 'meal' }[] = [];
    if (c.roster > 0 && !c.marked) list.push({ key: `${c.label}-att`, label: c.label, text: 'Attendance not taken', icon: 'att' });
    else if (c.marked && unmarked > 0) list.push({ key: `${c.label}-att`, label: c.label, text: `${unmarked} student${unmarked === 1 ? '' : 's'} unmarked`, icon: 'att' });
    if (c.roster > 0 && c.meals === null) list.push({ key: `${c.label}-meal`, label: c.label, text: 'Meals not entered', icon: 'meal' });
    return list;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="School overview"
        className="flex max-h-[94dvh] w-full max-w-2xl animate-slideUp flex-col overflow-hidden rounded-t-2xl bg-canvas shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center gap-2 bg-ink px-4 py-2 text-white">
          <School size={20} aria-hidden />
          <h2 className="min-w-0 flex-1 text-lg font-bold leading-tight">
            School overview
            <span className="block text-sm font-normal text-white/85">Today, {toDisplayDate(new Date())}</span>
          </h2>
          <button
            type="button"
            onClick={() => store.say(spokenSchool(summaries, totals.needAttention, store.getTeacherLang()))}
            className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg bg-white/15 px-3 text-sm font-semibold hover:bg-white/25"
            aria-label="Read the school overview aloud"
          >
            <Volume2 size={16} aria-hidden />
            <span className="hidden sm:inline">Read aloud</span>
          </button>
          <button type="button" onClick={onClose} className="icon-btn hover:bg-white/20">
            <X size={20} aria-hidden />
            <span className="sr-only">Close</span>
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <section className="card overflow-hidden" aria-label="Needs action today">
            <h3 className="flex items-baseline justify-between border-b border-rule bg-ink-soft/50 px-4 py-2 text-sm font-bold text-ink">
              {actions.length === 0 ? 'Needs action today' : `${actions.length} thing${actions.length === 1 ? '' : 's'} need attention`}
              {actions.length > 0 && <span className="text-xs font-semibold text-ink-mid">before 11:00</span>}
            </h3>
            {actions.length === 0 ? (
              <p className="flex items-center gap-2 px-4 py-3 text-sm font-semibold text-confirm-dark">
                <Check size={18} aria-hidden />
                Every class has attendance and meals entered for today.
              </p>
            ) : (
              <ul className="divide-y divide-rule">
                {actions.map((a) => (
                  <li key={a.key}>
                    <button type="button" onClick={() => openClass(a.label)} className="grid min-h-[60px] w-full grid-cols-[52px_1fr_auto] items-center gap-2.5 px-3.5 py-2 text-left hover:bg-ink-soft/40">
                      <span className="headline text-[26px] text-ink-deep">{a.label}</span>
                      <span className="min-w-0">
                        <span className={`block text-base font-semibold leading-tight ${a.icon === 'att' ? 'text-danger' : 'text-warn-dark'}`}>{a.text}</span>
                        <span className="block text-sm text-ink-mid">Class {a.label}</span>
                      </span>
                      <span className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-ink px-3.5 text-[15px] font-bold text-white">
                        Open
                        <ChevronRight size={16} aria-hidden />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="px-1 text-sm text-ink-mid">
            {totals.classes} class{totals.classes === 1 ? '' : 'es'} · {totals.students} students
            {rate !== null ? ` · ${totals.present} present (${rate}%)` : ''} · {totals.meals} meals recorded · {totals.needAttention} child{totals.needAttention === 1 ? '' : 'ren'} to follow up
          </p>

          {summaries.map((c) => {
            const pct = c.marked && c.roster > 0 ? Math.round((c.present / c.roster) * 100) : null;
            return (
              <section key={c.label} className={`card overflow-hidden ${c.label === store.activeClassLabel ? 'ring-2 ring-ink' : ''}`} aria-label={`Class ${c.label}`}>
                <button
                  type="button"
                  onClick={() => openClass(c.label)}
                  className="grid min-h-[66px] w-full grid-cols-[52px_1fr_auto] items-center gap-2.5 px-3.5 py-2 text-left hover:bg-ink-soft/40"
                >
                  <span className="headline text-[26px] text-ink-deep">{c.label}</span>
                  <span className="min-w-0">
                    {c.marked && pct !== null ? (
                      <>
                        <span className="block h-2 overflow-hidden rounded bg-ink-soft" aria-hidden>
                          <span className={`block h-full rounded ${pct < 85 ? 'bg-warn-dark' : 'bg-ink'}`} style={{ width: `${pct}%` }} />
                        </span>
                        <span className="mt-1 block text-sm text-ink-mid">
                          {c.present} of {c.roster} present, {pct}%
                          {c.absent > 0 && <span className="font-semibold text-danger"> · {c.absent} absent</span>}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="block text-base font-semibold leading-tight text-danger">Roll call not done</span>
                        <span className="block text-sm text-ink-mid">{c.roster} on roll</span>
                      </>
                    )}
                    <span className="block text-xs text-ink-mid">
                      {c.readingChecksThisWeek} reading checks this week
                      {markedBy(c.label) && <span className="font-semibold text-confirm-dark"> · Updated by {markedBy(c.label)}</span>}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {c.meals !== null ? (
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-confirm-dark">
                        <Check size={18} aria-hidden />
                        Meals {c.meals}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-warn-dark">
                        <Utensils size={16} aria-hidden />
                        No meals
                      </span>
                    )}
                    <ChevronRight size={18} className="text-ink-mid" aria-hidden />
                  </span>
                </button>
                {(c.absentNames.length > 0 || c.risks.length > 0) && (
                  <div className="space-y-1 border-t border-rule px-3.5 py-2 text-xs">
                    {c.absentNames.length > 0 && (
                      <p className="text-ink-mid">
                        <span className="font-bold text-danger">Absent:</span> {c.absentNames.join(', ')}
                      </p>
                    )}
                    {c.risks.slice(0, 3).map((r) => (
                      <p key={r.name} className="flex items-start gap-1.5 text-warn-dark">
                        <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden />
                        <span>
                          <strong>{r.name}</strong> · {r.reasons.join(' · ')}
                        </span>
                      </p>
                    ))}
                    {c.risks.length > 3 && <p className="text-ink-mid">+{c.risks.length - 3} more to follow up</p>}
                  </div>
                )}
              </section>
            );
          })}
          {summaries.length === 0 && <p className="rounded-xl bg-white p-4 text-center text-sm text-ink-mid ring-2 ring-inset ring-rule">No classes yet.</p>}
        </div>
      </div>
    </div>
  );
}
