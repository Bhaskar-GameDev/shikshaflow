import { useEffect, useMemo } from 'react';
import { ChevronRight, School, TriangleAlert, Utensils, Volume2, X } from 'lucide-react';
import { toISODate } from '../lib/dates';
import { spokenSchool } from '../lib/phrases';
import { schoolTotals, summarizeClass } from '../lib/school';
import { loadAttendanceHistory, loadClassWorkbook, loadReadingChecks } from '../store/storage';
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
        active ? store.attendanceHistory : loadAttendanceHistory(label),
        active ? store.readingChecks : loadReadingChecks(label),
        today,
      );
    }).filter((s): s is NonNullable<typeof s> => s !== null);
  }, [open, store.classList, store.activeClassLabel, store.workbook, store.attendanceHistory, store.readingChecks, today]);
  const totals = schoolTotals(summaries);
  /** Latest commit today per class, for "Marked by Lakshmi Ma'am · 09:12". */
  const markedBy = (label: string): string | null => {
    const r = store.syncLog.find(
      (x) => x.kind === 'commit' && x.at.startsWith(today) && (x.classLabel ?? '').split(', ').includes(label),
    );
    return r ? `${r.by ? `${r.by} · ` : ''}${r.at.slice(11, 16)}` : null;
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;

  const rate = totals.present + totals.absent > 0 ? Math.round((totals.present / (totals.present + totals.absent)) * 100) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Headteacher view"
        className="flex max-h-[94dvh] w-full max-w-2xl animate-slideUp flex-col overflow-hidden rounded-t-2xl bg-canvas shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center gap-2 bg-ink px-4 py-2 text-white">
          <School size={20} aria-hidden />
          <h2 className="flex-1 text-lg font-bold">Headteacher view · today</h2>
          <button
            type="button"
            onClick={() => store.say(spokenSchool(summaries, totals.needAttention, store.getTeacherLang()))}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-sm font-semibold hover:bg-white/25"
          >
            <Volume2 size={16} aria-hidden />
            <span className="hidden sm:inline">Read aloud</span>
          </button>
          <button type="button" onClick={onClose} className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-white/20">
            <X size={20} aria-hidden />
            <span className="sr-only">Close</span>
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-white p-3 text-center shadow-sm">
              <p className="text-2xl font-extrabold text-ink">{totals.students}</p>
              <p className="text-[11px] font-bold uppercase text-slate-500">students · {totals.classes} classes</p>
            </div>
            <div className="rounded-xl bg-confirm-soft p-3 text-center text-confirm-dark">
              <p className="text-2xl font-extrabold">{rate === null ? '-' : `${rate}%`}</p>
              <p className="text-[11px] font-bold uppercase">present ({totals.present})</p>
            </div>
            <div className="rounded-xl bg-warn-soft p-3 text-center text-amber-900">
              <p className="text-2xl font-extrabold">{totals.meals}</p>
              <p className="text-[11px] font-bold uppercase">meals logged</p>
            </div>
            <div className={`rounded-xl p-3 text-center ${totals.needAttention > 0 ? 'bg-danger-soft text-red-800' : 'bg-white text-slate-600'}`}>
              <p className="text-2xl font-extrabold">{totals.needAttention}</p>
              <p className="text-[11px] font-bold uppercase">need attention</p>
            </div>
          </div>

          {totals.notMarked.length > 0 && (
            <p className="flex items-center gap-2 rounded-xl border-2 border-warn bg-warn-soft px-3 py-2 text-sm font-semibold text-amber-900" role="status">
              <TriangleAlert size={16} aria-hidden />
              Attendance not taken yet: Class {totals.notMarked.join(', ')}
            </p>
          )}

          {summaries.map((c) => (
            <section key={c.label} className={`card overflow-hidden ${c.label === store.activeClassLabel ? 'ring-2 ring-ink' : ''}`} aria-label={`Class ${c.label}`}>
              <button
                type="button"
                onClick={() => {
                  if (c.label !== store.activeClassLabel) store.switchClass(c.label);
                  onClose();
                }}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ink-soft text-base font-extrabold text-ink">{c.label}</span>
                <span className="min-w-0 flex-1">
                  {c.marked ? (
                    <span className="block text-sm font-bold text-slate-800">
                      {c.present} / {c.roster} present
                      <span className="ml-2 font-semibold text-red-700">{c.absent} absent</span>
                    </span>
                  ) : (
                    <span className="block text-sm font-bold text-amber-800">Attendance not taken · {c.roster} students</span>
                  )}
                  <span className="mt-0.5 flex items-center gap-3 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <Utensils size={12} aria-hidden />
                      {c.meals === null ? 'Meals not logged' : `${c.meals} meals`}
                    </span>
                    <span>{c.readingChecksThisWeek} reading checks this week</span>
                  </span>
                  {markedBy(c.label) && <span className="mt-0.5 block text-xs font-semibold text-confirm-dark">Updated by {markedBy(c.label)}</span>}
                </span>
                <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden />
              </button>
              {(c.absentNames.length > 0 || c.risks.length > 0) && (
                <div className="space-y-1 border-t border-slate-100 px-4 py-2 text-xs">
                  {c.absentNames.length > 0 && (
                    <p className="text-slate-700">
                      <span className="font-bold text-red-800">Absent:</span> {c.absentNames.join(', ')}
                    </p>
                  )}
                  {c.risks.slice(0, 3).map((r) => (
                    <p key={r.name} className="flex items-start gap-1.5 text-amber-900">
                      <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden />
                      <span>
                        <strong>{r.name}</strong> · {r.reasons.join(' · ')}
                      </span>
                    </p>
                  ))}
                  {c.risks.length > 3 && <p className="text-slate-500">+{c.risks.length - 3} more need attention</p>}
                </div>
              )}
            </section>
          ))}
          {summaries.length === 0 && <p className="rounded-xl bg-white p-4 text-center text-sm text-slate-600">No classes yet.</p>}
        </div>
      </div>
    </div>
  );
}
