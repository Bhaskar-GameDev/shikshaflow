import { useMemo } from 'react';
import { Award, BarChart3, CalendarDays, Printer, Utensils } from 'lucide-react';
import { toISODate } from '../lib/dates';
import { PASS_FRACTION, attendanceRegister, maxMarksRange, reportDates, subjectStats } from '../lib/reports';
import type { ShikshaStore } from '../store/useShikshaStore';

/**
 * Class-wide Analytics & Printable Report Card / Attendance Register view.
 * Combines date-wise AttendanceHistory, MDM_Log, and Marks_PMR into an inspection-ready summary.
 */
export function ReportsPanel({ store }: { store: ShikshaStore }) {
  const { workbook, attendanceHistory, attendanceDate } = store;

  const attendanceSheet = workbook.sheets.find((s) => s.name === 'Attendance');
  const mdmSheet = workbook.sheets.find((s) => s.name === 'MDM_Log');
  const marksSheet = workbook.sheets.find((s) => s.name === 'Marks_PMR');

  const students = useMemo(
    () =>
      (attendanceSheet?.rows ?? [])
        .map((r) => ({
          roll: String(r.Roll_No ?? ''),
          name: String(r.Student_Name ?? '').trim(),
          status: String(r.Status ?? '').trim(),
        }))
        .filter((s) => s.name),
    [attendanceSheet],
  );

  // Local date, and only days up to today: a future-dated day is not attendance yet (SF-43).
  const today = toISODate(new Date());
  const recordedDates = useMemo(() => reportDates(attendanceHistory, today), [attendanceHistory, today]);
  const studentStats = useMemo(() => attendanceRegister(students, attendanceHistory, today), [students, attendanceHistory, today]);

  const todayPresent = students.filter((s) => /^(present|p)$/i.test(s.status)).length;
  const todayRate = students.length > 0 ? Math.round((todayPresent / students.length) * 100) : 0;

  const subjectCols = useMemo(
    () =>
      marksSheet
        ? marksSheet.columns.filter((c) => c !== 'Roll_No' && c !== 'Student_Name' && c !== 'Max_Marks')
        : [],
    [marksSheet],
  );

  // Each row is judged against its own Max_Marks, not row 1's (SF-43).
  const subjectAnalytics = useMemo(() => (marksSheet ? subjectStats(marksSheet.rows, subjectCols) : []), [marksSheet, subjectCols]);
  const maxRange = useMemo(() => maxMarksRange(marksSheet?.rows ?? []), [marksSheet]);
  const sameMax = maxRange.min === maxRange.max;

  const latestMdm = mdmSheet?.rows[mdmSheet.rows.length - 1];

  return (
    <div className="space-y-4 p-3 sm:p-4">
      {/* Report Header & Print button */}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
            <BarChart3 size={20} aria-hidden />
            Class {workbook.classLabel || '—'} · Summary Report
          </h2>
          <p className="text-xs text-slate-500">
            Generated from live register · Active attendance date: {attendanceDate}
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="btn-primary no-print"
        >
          <Printer size={16} aria-hidden />
          Print / Save PDF
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card p-3">
          <p className="label">Students</p>
          <p className="mt-1 text-2xl font-extrabold text-slate-900">{students.length}</p>
          <p className="text-xs text-slate-500">Enrolled</p>
        </div>
        <div className="card p-3">
          <p className="label">Selected Day</p>
          <p className="mt-1 text-2xl font-extrabold text-confirm-dark">{todayRate}%</p>
          <p className="text-xs text-slate-500">{todayPresent} / {students.length} present</p>
        </div>
        <div className="card p-3">
          <p className="label flex items-center gap-1"><CalendarDays size={12} aria-hidden /> Days Logged</p>
          <p className="mt-1 text-2xl font-extrabold text-ink">{recordedDates.length}</p>
          <p className="text-xs text-slate-500">Attendance history</p>
        </div>
        <div className="card p-3">
          <p className="label flex items-center gap-1"><Utensils size={12} aria-hidden /> Latest MDM</p>
          <p className="mt-1 text-2xl font-extrabold text-slate-900">{latestMdm ? String(latestMdm.MDM_Count ?? '—') : '—'}</p>
          <p className="text-xs text-slate-500">{latestMdm ? String(latestMdm.Date ?? '') : 'No entries yet'}</p>
        </div>
      </div>

      {/* Monthly Attendance Register Summary */}
      <section className="card p-4" aria-label="Attendance summary">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Cumulative Attendance Register</h3>
          <span className="text-xs text-slate-500">{recordedDates.length} day{recordedDates.length === 1 ? '' : 's'} tracked</span>
        </div>
        {studentStats.length === 0 ? (
          <p className="text-sm text-slate-500">No students enrolled yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
                  <th className="py-2 pr-3">Roll</th>
                  <th className="py-2 pr-3">Student</th>
                  <th className="py-2 pr-3 text-center">Present</th>
                  <th className="py-2 pr-3 text-center">Absent</th>
                  <th className="py-2 text-right">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {studentStats.map((s) => (
                  <tr key={`${s.roll}-${s.name}`}>
                    <td className="py-2 pr-3 font-mono text-xs text-slate-500">{s.roll}</td>
                    <td className="py-2 pr-3 font-semibold text-slate-800">{s.name}</td>
                    <td className="py-2 pr-3 text-center text-confirm-dark font-bold">{s.present}</td>
                    <td className="py-2 pr-3 text-center text-danger-dark font-bold">{s.absent}</td>
                    <td className="py-2 text-right">
                      {s.pctLabel === null ? (
                        <span className="text-slate-500">—</span>
                      ) : (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            s.band === 'good'
                              ? 'bg-confirm-soft text-confirm-dark'
                              : s.band === 'low'
                                ? 'bg-warn-soft text-warn-dark'
                                : 'bg-danger-soft text-danger-dark'
                          }`}
                        >
                          {s.pctLabel}%
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Subject-wise Marks Analytics */}
      <section className="card p-4" aria-label="Marks analytics">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Award size={16} className="text-ink" aria-hidden />
            Subject Performance ({sameMax ? `Max: ${maxRange.max}` : `Max: ${maxRange.min} to ${maxRange.max}, by student`})
          </h3>
          <span className="text-xs text-slate-500">
            Pass ≥ 35%{sameMax ? ` (${Math.ceil(maxRange.max * PASS_FRACTION)})` : " of each student's max marks"}
          </span>
        </div>
        {subjectAnalytics.length === 0 ? (
          <p className="text-sm text-slate-500">No subjects configured.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3 text-center">Graded</th>
                  <th className="py-2 pr-3 text-center">Avg</th>
                  <th className="py-2 pr-3 text-center">High</th>
                  <th className="py-2 pr-3 text-center">Low</th>
                  <th className="py-2 text-right">Pass Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {subjectAnalytics.map((sub) => (
                  <tr key={sub.col}>
                    <td className="py-2 pr-3 font-semibold text-slate-800">{sub.col}</td>
                    <td className="py-2 pr-3 text-center text-slate-600">
                      {sub.count}{sub.abCount > 0 ? ` (${sub.abCount} AB)` : ''}
                    </td>
                    <td className="py-2 pr-3 text-center font-bold text-ink">{sub.avg}</td>
                    <td className="py-2 pr-3 text-center text-confirm-dark font-semibold">{sub.high}</td>
                    <td className="py-2 pr-3 text-center text-danger-dark font-semibold">{sub.low}</td>
                    <td className="py-2 text-right font-bold text-slate-800">{sub.passRate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
