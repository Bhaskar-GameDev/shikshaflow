import { useEffect, useMemo, useState } from 'react';
import { inspectWorkbook } from '../agent/schema';
import { useModalFocus } from '../hooks/useModalFocus';
import { applyMapping, mappingForSheet, mappingNeedsReview, mappingProblem, STUDENT_FIELDS, suggestMapping, type ColumnMapping } from '../lib/importMapping';
import { duplicateNames } from '../lib/students';
import { validateClassLabel } from '../lib/validation';
import type { ParsedUpload } from '../lib/xlsxIO';
import type { Workbook } from '../types';

interface Props {
  upload: ParsedUpload | null;
  classLabels: string[];
  /** Students currently in a saved class, or null when the class does not exist. */
  studentCount: (label: string) => number | null;
  onCancel: () => void;
  /** `workbook` is the file with the teacher's column choices applied. */
  onConfirm: (label: string, workbook: Workbook) => void;
}

const NEW = '__new__';

/**
 * "Open an Excel register" used to replace whatever class the file's name suggested, without
 * naming it, and saved the file's Status column as today's attendance (SF-11). This dialog makes
 * the teacher choose the class, says exactly what will be replaced, and refuses files whose
 * student names repeat (names identify a student's history).
 */
export function ImportDialog({ upload, classLabels, studentCount, onCancel, onConfirm }: Props) {
  const detected = upload?.workbook.classLabel.trim() ?? '';
  const [choice, setChoice] = useState<string>(NEW);
  const [newLabel, setNewLabel] = useState('');
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);

  useEffect(() => {
    if (!upload) return;
    setMapping(suggestMapping(upload.workbook));
    setChoice(detected && classLabels.includes(detected) ? detected : NEW);
    setNewLabel(detected && !classLabels.includes(detected) ? detected : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upload]);

  const dialogRef = useModalFocus<HTMLDivElement>(!!upload, onCancel);

  // The file as it will be saved: the student-list tab with the chosen columns under their standard names.
  const mapped = useMemo(() => {
    if (!upload) return null;
    return mapping && !mappingProblem(mapping) ? applyMapping(upload.workbook, mapping) : upload.workbook;
  }, [upload, mapping]);
  const review = useMemo(() => !!upload && !!mapping && mappingNeedsReview(upload.workbook, mapping), [upload, mapping]);

  const facts = useMemo(() => {
    if (!upload || !mapped) return null;
    const schema = inspectWorkbook(mapped);
    const att = schema.attendance;
    const sheet = att ? mapped.sheets.find((s) => s.name === att.name) : undefined;
    const students = sheet && att?.cols.name ? sheet.rows.filter((r) => String(r[att.cols.name!] ?? '').trim()).length : 0;
    const statusFilled = !!(sheet && att?.cols.status && sheet.rows.some((r) => String(r[att.cols.status!] ?? '').trim()));
    return {
      tabs: upload.workbook.sheets.map((s) => s.name),
      hasAttendance: !!att,
      students,
      statusFilled,
      days: upload.history ? Object.keys(upload.history).length : 0,
      duplicates: duplicateNames(mapped),
      // The first students exactly as they will be read, so a wrong column shows at a glance.
      sample: sheet && att?.cols.name ? sheet.rows.filter((r) => String(r[att.cols.name!] ?? '').trim()).slice(0, 3).map((r) => [r.Roll_No, r[att.cols.name!], r.Parent_Phone].map((v) => String(v ?? '').trim()).filter(Boolean).join(' · ')) : [],
    };
  }, [upload, mapped]);

  if (!upload || !facts || !mapped) return null;

  const mappingError = mapping ? mappingProblem(mapping) : null;
  const mapSheet = mapping ? upload.workbook.sheets.find((s) => s.name === mapping.sheet) : undefined;
  const columnsBox = mapping && mapSheet && (
    <div className="mt-2 space-y-2">
      {upload.workbook.sheets.length > 1 && (
        <label className="flex items-center justify-between gap-2 text-sm text-slate-700">
          <span className="font-semibold">Student list is on tab</span>
          <select
            value={mapping.sheet}
            onChange={(e) => setMapping(mappingForSheet(upload.workbook, e.target.value))}
            className="min-h-11 w-1/2 rounded-lg border border-slate-300 bg-white px-2 text-sm"
          >
            {upload.workbook.sheets.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {STUDENT_FIELDS.map((f) => (
        <label key={f.key} className="flex items-center justify-between gap-2 text-sm text-slate-700">
          <span className="font-semibold">{f.label}</span>
          <select
            value={mapping.columns[f.key]}
            onChange={(e) => setMapping({ ...mapping, columns: { ...mapping.columns, [f.key]: e.target.value } })}
            className="min-h-11 w-1/2 rounded-lg border border-slate-300 bg-white px-2 text-sm"
          >
            <option value="">{f.required ? 'Choose a column…' : 'Not in this file'}</option>
            {mapSheet.columns.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      ))}
      {mappingError && <p className="text-xs font-semibold text-danger">{mappingError}</p>}
      {!mappingError && facts.sample.length > 0 && (
        <p className="rounded-lg bg-slate-100 p-2 text-xs text-slate-700">
          <span className="font-semibold">Read as: </span>
          {facts.sample.join(' | ')}
          {facts.students > facts.sample.length ? ` | … ${facts.students - facts.sample.length} more` : ''}
        </p>
      )}
    </div>
  );

  const label = choice === NEW ? newLabel.trim() : choice;
  const labelError = choice === NEW ? (newLabel.trim() ? validateClassLabel(newLabel, classLabels) : 'Type a class name, for example 6A.') : null;
  const current = choice === NEW ? null : studentCount(choice);
  const fewer = current !== null && facts.students < current;
  const blocked = !!labelError || facts.duplicates.length > 0 || !label || !!mappingError;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center" onClick={onCancel}>
      <div
        ref={dialogRef}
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

        {columnsBox &&
          (review ? (
            <div className="mt-4 rounded-lg border-2 border-warn/50 bg-warn-soft p-3">
              <p className="text-sm font-bold text-slate-900">Check the columns</p>
              <p className="text-xs text-slate-700">This file uses its own column names. Choose which column is which; the rest of the file is kept as it is.</p>
              {columnsBox}
            </div>
          ) : (
            <details className="mt-4 rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-bold text-slate-800">Columns found in this file</summary>
              {columnsBox}
            </details>
          ))}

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
          <button data-autofocus type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={current !== null ? 'btn bg-danger text-white hover:bg-danger-dark disabled:opacity-50' : 'btn-primary disabled:opacity-50'}
            disabled={blocked}
            onClick={() => onConfirm(label, mapped)}
          >
            {current !== null ? `Back up and replace Class ${choice}` : label ? `Open as Class ${label}` : 'Open'}
          </button>
        </div>
      </div>
    </div>
  );
}
