import { useMemo } from 'react';
import { Award, BarChart3, CalendarDays, Printer, Utensils } from 'lucide-react';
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

  const recordedDates = useMemo(() => Object.keys(attendanceHistory).sort(), [attendanceHistory]);

  const studentStats = useMemo(() => {
    return students.map((s) => {
      let present = 0;
      let absent = 0;
      for (const date of recordedDates) {
        const st = attendanceHistory[date]?.[s.name];
        if (st === 'Present') present++;
        else if (st === 'Absent') absent++;
      }
      const total = present + absent;
      const pct = total > 0 ? Math.round((present / total) * 100) : null;
      return { ...s, present, absent, total, pct };
    });
  }, [students, recordedDates, attendanceHistory]);

  const todayPresent = students.filter((s) => /^(present|p)$/i.test(s.status)).length;
  const todayRate = students.length > 0 ? Math.round((todayPresent / students.length) * 100) : 0;

  const subjectCols = useMemo(
    () =>
      marksSheet
        ? marksSheet.columns.filter((c) => c !== 'Roll_No' && c !== 'Student_Name' && c !== 'Max_Marks')
        : [],
    [marksSheet],
  );

  const maxMarks = Number(marksSheet?.rows[0]?.Max_Marks) || 20;

  const subjectAnalytics = useMemo(() => {
    if (!marksSheet || subjectCols.length === 0) return [];
    const passThreshold = maxMarks * 0.35;
    return subjectCols.map((col) => {
      const scores: number[] = [];
      let abCount = 0;
      for (const r of marksSheet.rows) {
        const v = r[col];
        if (typeof v === 'number' && !Number.isNaN(v)) {
          scores.push(v);
        } else if (typeof v === 'string' && /^(ab|absent)$/i.test(v.trim())) {
          abCount++;
        } else if (v !== null && v !== '' && !Number.isNaN(Number(v))) {
          scores.push(Number(v));
        }
      }
      const avg = scores.length > 0 ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '—';
      const high = scores.length > 0 ? Math.max(...scores) : '—';
      const low = scores.length > 0 ? Math.min(...scores) : '—';
      const passed = scores.filter((s) => s >= passThreshold).length;
      const passRate = scores.length > 0 ? `${Math.round((passed / scores.length) * 100)}%` : '—';
      return { col, count: scores.length, abCount, avg, high, low, passRate };
    });
  }, [marksSheet, subjectCols, maxMarks]);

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
                      {s.pct === null ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            s.pct >= 75
                              ? 'bg-confirm-soft text-confirm-dark'
                              : s.pct >= 50
                                ? 'bg-warn-soft text-warn-dark'
                                : 'bg-danger-soft text-danger-dark'
                          }`}
                        >
                          {s.pct}%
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
            Subject Performance (Max: {maxMarks})
          </h3>
          <span className="text-xs text-slate-500">Pass ≥ 35% ({Math.ceil(maxMarks * 0.35)})</span>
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
