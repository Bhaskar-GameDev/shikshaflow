import { useEffect, useMemo, useRef, useState } from 'react';
import { inspectWorkbook } from '../agent/schema';
import { duplicateNames } from '../lib/students';
import { validateClassLabel } from '../lib/validation';
import type { ParsedUpload } from '../lib/xlsxIO';

interface Props {
  upload: ParsedUpload | null;
  classLabels: string[];
  /** Students currently in a saved class, or null when the class does not exist. */
  studentCount: (label: string) => number | null;
  onCancel: () => void;
  onConfirm: (label: string) => void;
}

const NEW = '__new__';

/**
 * "Open an Excel register" used to replace whatever class the file's name suggested, without
 * naming it, and saved the file's Status column as today's attendance (SF-11). This dialog makes
 * the teacher choose the class, says exactly what will be replaced, and refuses files whose
 * student names repeat (names identify a student's history).
 */
export function ImportDialog({ upload, classLabels, studentCount, onCancel, onConfirm }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const detected = upload?.workbook.classLabel.trim() ?? '';
  const [choice, setChoice] = useState<string>(NEW);
  const [newLabel, setNewLabel] = useState('');

  useEffect(() => {
    if (!upload) return;
    setChoice(detected && classLabels.includes(detected) ? detected : NEW);
    setNewLabel(detected && !classLabels.includes(detected) ? detected : '');
    cancelRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upload]);

  useEffect(() => {
    if (!upload) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [upload, onCancel]);

  const facts = useMemo(() => {
    if (!upload) return null;
    const schema = inspectWorkbook(upload.workbook);
    const att = schema.attendance;
    const sheet = att ? upload.workbook.sheets.find((s) => s.name === att.name) : undefined;
    const students = sheet && att?.cols.name ? sheet.rows.filter((r) => String(r[att.cols.name!] ?? '').trim()).length : 0;
    const statusFilled = !!(sheet && att?.cols.status && sheet.rows.some((r) => String(r[att.cols.status!] ?? '').trim()));
    return {
      tabs: upload.workbook.sheets.map((s) => s.name),
      hasAttendance: !!att,
      students,
      statusFilled,
      days: upload.history ? Object.keys(upload.history).length : 0,
      duplicates: duplicateNames(upload.workbook),
    };
  }, [upload]);

  if (!upload || !facts) return null;

  const label = choice === NEW ? newLabel.trim() : choice;
  const labelError = choice === NEW ? (newLabel.trim() ? validateClassLabel(newLabel, classLabels) : 'Type a class name, for example 6A.') : null;
  const current = choice === NEW ? null : studentCount(choice);
  const fewer = current !== null && facts.students < current;
  const blocked = !!labelError || facts.duplicates.length > 0 || !label;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        className="max-h-[90vh] w-full max-w-md animate-slideUp overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="import-title" className="text-lg font-bold text-slate-900">
          Open {upload.workbook.fileName}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {facts.tabs.length} tab{facts.tabs.length === 1 ? '' : 's'} ({facts.tabs.join(', ')}) ·{' '}
          {facts.hasAttendance ? `${facts.students} student${facts.students === 1 ? '' : 's'}` : 'no attendance tab found'}
          {facts.days > 0 ? ` · ${facts.days} day${facts.days === 1 ? '' : 's'} of attendance history` : ''}
        </p>

        <label htmlFor="import-class" className="mt-4 block text-sm font-bold text-slate-800">
          Which class is this file for?
        </label>
        <select
          id="import-class"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          {classLabels.map((l) => (
            <option key={l} value={l}>
              Replace Class {l}
            </option>
          ))}
          <option value={NEW}>A new class…</option>
        </select>
        {choice === NEW && (
          <>
            <input
              type="text"
              aria-label="New class name"
              placeholder="Class name, e.g. 7C"
              value={newLabel}
              maxLength={12}
              onChange={(e) => setNewLabel(e.target.value)}
              className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {labelError && <p className="mt-1 text-xs font-semibold text-danger">{labelError}</p>}
          </>
        )}

        <ul className="mt-4 space-y-2 text-sm leading-relaxed text-slate-700">
          {current !== null && (
            <li className={fewer ? 'rounded-lg bg-danger-soft p-2 font-semibold text-danger' : ''}>
              Class {choice} will be replaced: {current} → {facts.students} student{facts.students === 1 ? '' : 's'}.
              {fewer ? ' The file has fewer students than the class - check it is the right file.' : ''}
            </li>
          )}
          {current !== null && <li>A backup of Class {choice}, with its full attendance history, is downloaded first.</li>}
          {facts.days > 0 ? (
            <li>{facts.days} day{facts.days === 1 ? '' : 's'} of attendance will be restored from the file.</li>
          ) : facts.statusFilled ? (
            <li>
              The file's Status column is <b>not</b> saved as today's attendance (the file does not say which day it is for).
              Today's roll call starts blank, or keeps what was already taken today.
            </li>
          ) : null}
          {facts.duplicates.length > 0 && (
            <li className="rounded-lg bg-danger-soft p-2 font-semibold text-danger">
              These names appear more than once: {facts.duplicates.join(', ')}. Each student needs a different name (add a
              surname or initial) - fix the file and open it again.
            </li>
          )}
        </ul>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button ref={cancelRef} type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={current !== null ? 'btn bg-danger text-white hover:bg-danger-dark disabled:opacity-50' : 'btn-primary disabled:opacity-50'}
            disabled={blocked}
            onClick={() => onConfirm(label)}
          >
            {current !== null ? `Back up and replace Class ${choice}` : label ? `Open as Class ${label}` : 'Open'}
          </button>
        </div>
      </div>
    </div>
  );
}
