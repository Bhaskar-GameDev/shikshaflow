import { useEffect, useMemo, useState } from 'react';
import { Check, CheckCheck, Mic, Search, UserPlus, Utensils, X } from 'lucide-react';
import { inspectWorkbook } from '../agent';
import { normalizeDateCell } from '../lib/dates';
import { classifyStatus, type DayStatus } from '../lib/dayAttendance';
import type { ShikshaStore } from '../store/useShikshaStore';

/**
 * The simple attendance screen: one big list, one tap per child.
 *
 * 1. Tap "Absent" for each child who is not here.
 * 2. Press "Mark the rest present".
 * 3. Confirm the meal count.
 * Every tap saves straight away to the day shown in the date bar.
 */

type Filter = 'all' | 'absent' | 'unmarked';

interface Student {
  rowIndex: number;
  name: string;
  roll: string;
  status: DayStatus;
}

export function AttendanceScreen({ store, onSpeak, onOpenManage }: { store: ShikshaStore; onSpeak: () => void; onOpenManage: () => void }) {
  const { workbook, attendanceDate } = store;
  const schema = useMemo(() => inspectWorkbook(workbook), [workbook]);
  const att = schema.attendance;
  const sheet = att ? workbook.sheets.find((s) => s.name === att.name) : undefined;

  const students: Student[] = useMemo(() => {
    if (!att || !sheet || !att.cols.name || !att.cols.status) return [];
    const { name, status, roll } = att.cols;
    return sheet.rows
      .map((r, rowIndex) => ({
        rowIndex,
        name: String(r[name] ?? '').trim(),
        roll: roll ? String(r[roll] ?? '').trim() : '',
        status: classifyStatus(r[status]),
      }))
      .filter((s) => s.name !== '');
  }, [att, sheet]);

  const present = students.filter((s) => s.status === 'Present').length;
  const absent = students.filter((s) => s.status === 'Absent').length;
  const unmarked = students.length - present - absent;
  const done = students.length > 0 && unmarked === 0;

  // Meals already logged for this day, if any.
  const mdmSheet = schema.mdm ? workbook.sheets.find((s) => s.name === schema.mdm!.name) : undefined;
  const mdmRow = mdmSheet?.rows.find((r) => normalizeDateCell(r[schema.mdm!.cols.date ?? 'Date'] ?? null) === attendanceDate);
  const loggedMeals = mdmRow && schema.mdm?.cols.mdm ? Number(mdmRow[schema.mdm.cols.mdm]) : null;
  const [meals, setMeals] = useState<string>('');
  useEffect(() => {
    setMeals(String(loggedMeals !== null && Number.isFinite(loggedMeals) ? loggedMeals : present));
  }, [attendanceDate, present, loggedMeals]);

  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = students.filter(
    (s) =>
      (filter === 'all' || (filter === 'absent' ? s.status === 'Absent' : s.status === '')) &&
      (!q || s.name.toLowerCase().includes(q) || s.roll === q),
  );

  if (!att || !att.cols.status || students.length === 0) {
    return (
      <section className="card p-6 text-center">
        <UserPlus size={40} className="mx-auto text-ink" aria-hidden />
        <h2 className="mt-3 text-lg font-bold text-slate-900">No students yet</h2>
        <p className="mt-1 text-sm text-slate-600">Add your class list once. After that, attendance takes one tap per child.</p>
        <button type="button" onClick={onOpenManage} className="btn-primary mx-auto mt-4 min-h-12 px-5">
          <UserPlus size={18} aria-hidden />
          Add students
        </button>
      </section>
    );
  }

  const pct = Math.round(((present + absent) / students.length) * 100);
  const mealsNum = Number(meals);
  const mealsValid = meals.trim() !== '' && Number.isInteger(mealsNum) && mealsNum >= 0 && mealsNum <= students.length;

  return (
    <div className="space-y-3">
      {/* ── Summary ─────────────────────────────────────────── */}
      <section className="card p-4" aria-label="Attendance summary">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Tile n={present} label="Present" sub="उपस्थित" tone="green" />
          <Tile n={absent} label="Absent" sub="अनुपस्थित" tone="red" />
          <Tile n={unmarked} label="Not marked" sub="बाकी" tone="grey" />
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Attendance progress">
          <div className="h-full rounded-full bg-confirm transition-all" style={{ width: `${pct}%` }} />
        </div>

        {!done ? (
          <>
            <ol className="mt-3 space-y-1 text-sm text-slate-700">
              <li>
                <b>1.</b> Tap <span className="font-bold text-danger">Absent</span> for each child who is not here.
              </li>
              <li>
                <b>2.</b> Then press the green button.
              </li>
            </ol>
            <button type="button" onClick={store.markRestPresent} className="btn-confirm mt-3 min-h-14 w-full text-base">
              <CheckCheck size={22} aria-hidden />
              Mark the rest present ({unmarked})
            </button>
          </>
        ) : (
          <div className="mt-3 rounded-xl bg-confirm-soft p-3">
            <p className="flex items-center gap-2 font-bold text-confirm-dark">
              <Check size={20} aria-hidden />
              Attendance done · {present} of {students.length} present
            </p>
            {absent > 0 && (
              <p className="mt-1 text-sm text-slate-700">
                Absent: {students.filter((s) => s.status === 'Absent').map((s) => s.name).join(', ')}
              </p>
            )}
            {schema.mdm && (
              <div className="mt-3 border-t border-confirm/20 pt-3">
                <label htmlFor="meals" className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <Utensils size={16} aria-hidden />
                  Mid-day meals served
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="meals"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={students.length}
                    value={meals}
                    onChange={(e) => setMeals(e.target.value)}
                    className="h-12 w-24 rounded-lg border-2 border-slate-300 bg-white px-3 text-lg font-bold focus:border-ink"
                  />
                  <button
                    type="button"
                    disabled={!mealsValid}
                    onClick={() => store.syncMdmFromAttendance(mealsNum)}
                    className="btn-primary min-h-12 flex-1"
                  >
                    {loggedMeals !== null && loggedMeals === mealsNum ? 'Meals saved ✓' : 'Save meals'}
                  </button>
                </div>
                {!mealsValid && <p className="mt-1 text-xs text-danger">Enter a number from 0 to {students.length}.</p>}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── Student list ────────────────────────────────────── */}
      <section className="card p-3" aria-label="Students">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a child by name or roll no."
            aria-label="Find a student"
            className="h-12 w-full rounded-lg border-2 border-slate-200 pl-10 pr-3 text-base focus:border-ink"
          />
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 text-sm" role="tablist" aria-label="Show">
          {(
            [
              ['all', `All ${students.length}`],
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
              className={`min-h-10 rounded-md font-semibold ${filter === id ? 'bg-white text-ink shadow-sm' : 'text-slate-600'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <ul className="mt-2 divide-y divide-slate-100">
          {shown.map((s) => (
            <li key={s.rowIndex} className="flex items-center gap-3 py-2">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  s.status === 'Present' ? 'bg-confirm-soft text-confirm-dark' : s.status === 'Absent' ? 'bg-danger-soft text-danger-dark' : 'bg-slate-100 text-slate-500'
                }`}
                aria-hidden
              >
                {s.roll || '·'}
              </span>
              <span className="min-w-0 flex-1 truncate text-base font-semibold text-slate-900">{s.name}</span>
              <div className="flex shrink-0 gap-1.5" role="group" aria-label={`${s.name}: ${s.status || 'not marked'}`}>
                <button
                  type="button"
                  aria-pressed={s.status === 'Present'}
                  onClick={() => store.toggleAttendanceStatus(s.rowIndex, 'Present')}
                  className={`flex h-11 min-w-[3rem] items-center justify-center gap-1 rounded-lg border-2 px-2 text-sm font-bold transition-colors ${
                    s.status === 'Present' ? 'border-confirm bg-confirm text-white' : 'border-slate-200 text-slate-500 hover:border-confirm'
                  }`}
                >
                  <Check size={18} aria-hidden />
                  <span className="sr-only sm:not-sr-only">Present</span>
                  <span className="sm:hidden" aria-hidden>P</span>
                </button>
                <button
                  type="button"
                  aria-pressed={s.status === 'Absent'}
                  onClick={() => store.toggleAttendanceStatus(s.rowIndex, 'Absent')}
                  className={`flex h-11 min-w-[3rem] items-center justify-center gap-1 rounded-lg border-2 px-2 text-sm font-bold transition-colors ${
                    s.status === 'Absent' ? 'border-danger bg-danger text-white' : 'border-slate-200 text-slate-500 hover:border-danger'
                  }`}
                >
                  <X size={18} aria-hidden />
                  <span className="sr-only sm:not-sr-only">Absent</span>
                  <span className="sm:hidden" aria-hidden>A</span>
                </button>
              </div>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="py-6 text-center text-sm text-slate-500">
              {q ? `No child matches “${query}”.` : filter === 'absent' ? 'Nobody is marked absent.' : 'Everyone is marked.'}
            </li>
          )}
        </ul>
      </section>

      <button type="button" onClick={onSpeak} className="btn-ghost min-h-12 w-full border border-slate-200 bg-white">
        <Mic size={18} aria-hidden />
        Prefer speaking? Say “Ravi aur Sita absent”
      </button>
      <p className="text-center text-xs text-slate-500">Every tap saves automatically.</p>
    </div>
  );
}

function Tile({ n, label, sub, tone }: { n: number; label: string; sub: string; tone: 'green' | 'red' | 'grey' }) {
  const cls = tone === 'green' ? 'bg-confirm-soft text-confirm-dark' : tone === 'red' ? 'bg-danger-soft text-danger-dark' : 'bg-slate-100 text-slate-600';
  return (
    <div className={`rounded-xl px-2 py-2.5 ${cls}`}>
      <div className="text-2xl font-extrabold leading-none">{n}</div>
      <div className="mt-1 text-xs font-bold">{label}</div>
      <div className="text-[11px] opacity-80">{sub}</div>
    </div>
  );
}
