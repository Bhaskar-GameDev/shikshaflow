import { useEffect, useMemo, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { ArrowLeft, BookOpen, MessageCircle, Phone, Search, TriangleAlert, X } from 'lucide-react';
import { toISODate } from '../lib/dates';
import { ATTENDANCE_FLOOR, attendanceFor, computeRisks, marksFor, pctText } from '../lib/insights';
import { ACTION_LABEL, useAuditLog } from '../lib/audit';
import type { ShikshaStore } from '../store/useShikshaStore';

/** Parent phone -> wa.me / tel links. */
export function contactLinks(phone: string, text: string): { tel: string; whatsapp: string } | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const intl = digits.length === 10 ? `91${digits}` : digits;
  return { tel: `tel:+${intl}`, whatsapp: `https://wa.me/${intl}?text=${encodeURIComponent(text)}` };
}

export function useClassInsights(store: ShikshaStore) {
  const { workbook, attendanceHistory, readingChecks } = store;
  return useMemo(() => {
    const att = workbook.sheets.find((s) => s.name === 'Attendance');
    const marks = workbook.sheets.find((s) => s.name === 'Marks_PMR');
    const students = (att?.rows ?? [])
      .map((r) => ({ name: String(r.Student_Name ?? '').trim(), roll: String(r.Roll_No ?? ''), phone: String(r.Parent_Phone ?? '') }))
      .filter((s) => s.name);
    const today = toISODate(new Date());
    const risks = computeRisks(
      students.map((s) => s.name),
      attendanceHistory,
      today,
      marks?.rows ?? [],
      marks?.columns ?? [],
      readingChecks,
    );
    return { students, risks, today, marksRows: marks?.rows ?? [], marksColumns: marks?.columns ?? [] };
  }, [workbook, attendanceHistory, readingChecks]);
}

const DAY_TONE = { Present: 'bg-confirm', Absent: 'bg-danger', '': 'bg-slate-200' } as const;

function Profile({ store, name, onBack, onReadingCheck }: { store: ShikshaStore; name: string; onBack: (() => void) | null; onReadingCheck: (name: string) => void }) {
  const insights = useClassInsights(store);
  const student = insights.students.find((s) => s.name === name);
  const att = attendanceFor(name, store.attendanceHistory, insights.today);
  const marks = marksFor(name, insights.marksRows, insights.marksColumns);
  const risk = insights.risks.find((r) => r.name === name);
  const reading = store.readingChecks.filter((r) => r.student === name).sort((a, b) => a.at.localeCompare(b.at));
  const first = name.split(' ')[0];
  const links = student ? contactLinks(student.phone, `Namaste, this is ${first}'s class teacher (Class ${store.workbook.classLabel}). Please call me when you can.`) : null;
  const maxWpm = Math.max(60, ...reading.map((r) => r.wpm));
  const log = useAuditLog();
  const history = log
    .filter((e) => !e.classLabel || e.classLabel.split(', ').includes(store.workbook.classLabel))
    .flatMap((e) => e.details.filter((d) => d.student === name).map((d, i) => ({ key: `${e.id}-${i}`, e, d })))
    .slice(0, 12);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        {onBack && (
          <button type="button" onClick={onBack} className="icon-btn hover:bg-slate-100">
            <ArrowLeft size={18} aria-hidden />
            <span className="sr-only">All students</span>
          </button>
        )}
        <div className="min-w-0">
          <h3 className="truncate text-xl font-extrabold text-ink">{name}</h3>
          <p className="text-sm text-slate-600">
            Class {store.workbook.classLabel} · Roll {student?.roll || '-'}
          </p>
        </div>
      </div>

      {risk && (
        <div className="rounded-xl border-2 border-warn bg-warn-soft p-3 text-amber-900">
          <p className="flex items-center gap-2 text-sm font-bold">
            <TriangleAlert size={16} aria-hidden />
            Needs attention
          </p>
          <ul className="mt-1 list-disc pl-6 text-sm">
            {risk.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {links && (
        <div className="grid grid-cols-2 gap-2">
          <a href={links.tel} className="btn-ghost min-h-11">
            <Phone size={16} aria-hidden />
            Call parent
          </a>
          <a href={links.whatsapp} target="_blank" rel="noreferrer" className="btn-confirm min-h-11">
            <MessageCircle size={16} aria-hidden />
            WhatsApp
          </a>
        </div>
      )}

      <section>
        <p className="label mb-2">Attendance</p>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-ink-soft py-2 text-ink">
            <p className="text-2xl font-extrabold">{att.pctLabel === null ? '-' : `${att.pctLabel}%`}</p>
            <p className="text-[11px] font-bold uppercase">overall</p>
          </div>
          <div className="rounded-xl bg-danger-soft py-2 text-red-800">
            <p className="text-2xl font-extrabold">{att.absentThisMonth.length}</p>
            <p className="text-[11px] font-bold uppercase">absent this month</p>
          </div>
          <div className={`rounded-xl py-2 ${att.absentStreak >= 3 ? 'bg-danger text-white' : 'bg-slate-100 text-slate-700'}`}>
            <p className="text-2xl font-extrabold">{att.absentStreak}</p>
            <p className="text-[11px] font-bold uppercase">days in a row</p>
          </div>
        </div>
        {att.recent.length > 0 && (
          <div className="mt-2 flex gap-1" aria-label="Last school days, oldest to newest">
            {att.recent.map((d) => (
              <span key={d.date} title={`${d.date}: ${d.status || 'not marked'}`} className={`h-6 flex-1 rounded ${DAY_TONE[d.status]}`} />
            ))}
          </div>
        )}
      </section>

      {marks.length > 0 && (
        <section>
          <p className="label mb-2">Marks</p>
          <div className="space-y-1.5">
            {marks.map((m) => {
              const pct = typeof m.value === 'number' ? m.value / m.max : 0;
              return (
                <div key={m.subject} className="flex items-center gap-2 text-sm">
                  <span className="w-28 shrink-0 truncate text-slate-700">{m.subject.replace(/_/g, ' ')}</span>
                  <span className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <span className={`block h-full rounded-full ${pct < 0.35 ? 'bg-danger' : pct < 0.6 ? 'bg-warn' : 'bg-confirm'}`} style={{ width: `${pct * 100}%` }} />
                  </span>
                  <span className="w-14 shrink-0 text-right font-semibold tabular-nums">{m.value === null ? '-' : m.value === 'AB' ? 'AB' : `${m.value}/${m.max}`}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section>
        <p className="label mb-2">History · who changed what</p>
        {history.length === 0 ? (
          <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-600">No changes recorded yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {history.map(({ key, e, d }) => (
              <li key={key} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <span className={/→\s*absent\s*$/i.test(d.text) ? 'font-semibold text-red-800' : 'text-slate-800'}>{d.text}</span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  {e.actor} · {ACTION_LABEL[e.action]} · {e.at.slice(0, 16)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <p className="label">Reading checks</p>
          <button type="button" onClick={() => onReadingCheck(name)} className="-my-2 inline-flex min-h-11 items-center gap-1 text-xs font-bold text-ink hover:underline">
            <BookOpen size={14} aria-hidden />
            New reading check
          </button>
        </div>
        {reading.length === 0 ? (
          <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-600">No reading checks yet.</p>
        ) : (
          <div className="flex items-end gap-2" aria-label="Words per minute over time">
            {reading.slice(-8).map((r) => (
              <div key={r.id} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-xs font-bold tabular-nums text-slate-700">{r.wpm}</span>
                <span
                  className={`w-full rounded-t ${r.accuracy < 0.6 ? 'bg-danger' : r.accuracy < 0.8 ? 'bg-warn' : 'bg-confirm'}`}
                  style={{ height: `${Math.max(8, (r.wpm / maxWpm) * 80)}px` }}
                  title={`${r.at.slice(0, 10)} · ${r.wpm} wpm · ${pctText(r.accuracy * 100, [60, 80])}% · level ${r.level}`}
                />
                <span className="text-[10px] text-slate-600">{r.at.slice(5, 10)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** Student list + profile in one modal. Opens on a specific student, or the list when `name` is null. */
export function StudentsModal({
  store,
  open,
  name,
  onClose,
  onReadingCheck,
}: {
  store: ShikshaStore;
  open: boolean;
  name: string | null;
  onClose: () => void;
  onReadingCheck: (name: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(name);
  const [query, setQuery] = useState('');
  const insights = useClassInsights(store);
  useEffect(() => {
    if (open) {
      setSelected(name);
      setQuery('');
    }
  }, [open, name]);
  const dialogRef = useModalFocus<HTMLDivElement>(open, onClose);
  if (!open) return null;

  const riskByName = new Map(insights.risks.map((r) => [r.name, r]));
  const q = query.trim().toLowerCase();
  const list = insights.students.filter((s) => !q || s.name.toLowerCase().includes(q) || s.roll.includes(q));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={selected ? `${selected} profile` : 'Students'}
        className="flex max-h-[92dvh] w-full max-w-lg animate-slideUp flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between bg-ink px-4 py-2 text-white">
          <h2 className="text-lg font-bold">{selected ? 'Student profile' : `Students · Class ${store.workbook.classLabel}`}</h2>
          <button type="button" onClick={onClose} className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/20">
            <X size={20} aria-hidden />
            <span className="sr-only">Close</span>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {selected ? (
            <Profile
              store={store}
              name={selected}
              onBack={name ? null : () => setSelected(null)}
              onReadingCheck={(n) => {
                onClose();
                onReadingCheck(n);
              }}
            />
          ) : (
            <div className="space-y-2">
              <label className="relative block">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name or roll"
                  aria-label="Search students by name or roll number"
                  className="h-11 w-full rounded-lg border-2 border-slate-300 pl-9 pr-3 text-sm focus:border-ink"
                />
              </label>
              <ul className="divide-y divide-slate-100">
                {list.map((s) => {
                  // Colour from the unrounded value, text from pctLabel: 74.5% is red and reads "74.5%", never "75%" (SF-43).
                  const { pct, pctLabel } = attendanceFor(s.name, store.attendanceHistory, insights.today);
                  const risk = riskByName.get(s.name);
                  return (
                    <li key={s.name}>
                      <button type="button" onClick={() => setSelected(s.name)} className="flex min-h-11 w-full items-center gap-3 px-1 py-2.5 text-left hover:bg-slate-50">
                        <span className="w-7 shrink-0 text-xs font-bold text-slate-600">{s.roll}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-slate-800">{s.name}</span>
                          {risk && <span className="block truncate text-xs text-amber-800">{risk.reasons[0]}</span>}
                        </span>
                        {risk && <TriangleAlert size={16} className="shrink-0 text-warn" aria-label="Needs attention" />}
                        <span className={`min-w-11 shrink-0 text-right text-sm font-bold tabular-nums ${pct !== null && pct < ATTENDANCE_FLOOR ? 'text-danger-dark' : 'text-slate-700'}`}>
                          {pctLabel === null ? '-' : `${pctLabel}%`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
