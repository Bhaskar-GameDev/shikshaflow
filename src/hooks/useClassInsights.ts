import { useMemo } from 'react';
import { toISODate } from '../lib/dates';
import { computeRisks } from '../lib/insights';
import type { ShikshaStore } from '../store/useShikshaStore';

/**
 * Shared by the always-visible RiskCard and the lazily loaded student profile screen. It used to
 * live in StudentProfile.tsx, which pulled that whole screen into the first download although
 * App.tsx loads it on demand (the build warned about it).
 */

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
