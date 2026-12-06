import { STUDENT_ID_COL } from '../lib/students';
import { useEffect, useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import {
  BookMarked,
  BookOpen,
  CheckCircle2,
  Columns3,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
  GraduationCap,
  Save,
  AlertTriangle,
} from 'lucide-react';
import type { ShikshaStore } from '../store/useShikshaStore';
import type { ClassMeta } from '../store/storage';
import type { Row } from '../types';
import { coreColumns } from '../agent';
import { logEvent, type AuditDetail } from '../lib/audit';
import { deleteTabWarning, removeColumnWarning, type DeleteQuestion } from '../lib/confirmText';
import { ConfirmDialog } from './ConfirmDialog';
import {
  sanitizePhoneInput,
  validateClassLabel,
  validateMaxMarks,
  validatePhone,
  validateStudentName,
  validateSubjectName,
} from '../lib/validation';

type Tab = 'classes' | 'students' | 'subjects' | 'sheets';

interface Props {
  open: boolean;
  initialTab?: Tab;
  store: ShikshaStore;
  classList: ClassMeta[];
  activeClassLabel: string;
  onClose: () => void;
  /** Headteachers manage classes; teachers only edit their own students, subjects and tabs. */
  canManageClasses?: boolean;
  onClassRenamed?: (oldLabel: string, newLabel: string) => void;
  onClassDeleted?: (label: string) => void;
}

/* ─── Students tab ──────────────────────────────────────────────── */

interface StudentRow {
  roll: string;
  name: string;
  phone: string;
  _id: string; // internal key for react
  /** Permanent Student_ID ('' for a student added in this editor). */
  sid: string;
  /** The name this student had when the editor opened ('' when new): a change is a rename. */
  origName: string;
}

function studentsFromWorkbook(store: ShikshaStore): StudentRow[] {
  const attendance = store.workbook.sheets.find((s) => s.name === 'Attendance');
  if (!attendance) return [];
  return attendance.rows.map((r, i) => ({
    roll: String(r.Roll_No ?? i + 1),
    name: String(r.Student_Name ?? ''),
    phone: String(r.Parent_Phone ?? ''),
    _id: `${i}-${String(r.Roll_No)}`,
    sid: String(r[STUDENT_ID_COL] ?? ''),
    origName: String(r.Student_Name ?? '').trim(),
  }));
}

function StudentsTab({ store, onClose }: { store: ShikshaStore; onClose: () => void }) {
  const [rows, setRows] = useState<StudentRow[]>(() => studentsFromWorkbook(store));
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const update = (i: number, field: keyof Omit<StudentRow, '_id'>, value: string) => {
    const clean = field === 'phone' ? sanitizePhoneInput(value) : value;
    setRows((r) => r.map((s, idx) => (idx === i ? { ...s, [field]: clean } : s)));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[`${i}-${field}`];
      return next;
    });
    setDirty(true);
  };

  const addStudent = () => {
    // Next number after the highest roll in use: removing a student never renumbers the others.
    const highest = rows.reduce((n, s) => Math.max(n, parseInt(s.roll, 10) || 0), 0);
    const nextRoll = String(highest + 1).padStart(2, '0');
    setRows((r) => [...r, { roll: nextRoll, name: '', phone: '', _id: `new-${Date.now()}`, sid: '', origName: '' }]);
    setDirty(true);
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  const removeStudent = (i: number) => {
    // Roll numbers are kept as they are (they are on report cards and the school register).
    setRows((r) => r.filter((_, idx) => idx !== i));
    setErrors({});
    setDirty(true);
    setConfirmDeleteIdx(null);
  };

  const handleSave = () => {
    const nextErrors: Record<string, string> = {};
    const seenNames = new Set<string>();

    rows.forEach((s, i) => {
      // Skip completely empty trailing rows
      if (!s.name.trim() && !s.phone.trim()) return;
      const nameErr = validateStudentName(s.name);
      if (nameErr) nextErrors[`${i}-name`] = nameErr;
      else {
        const key = s.name.trim().toLowerCase();
        if (seenNames.has(key)) nextErrors[`${i}-name`] = 'Duplicate student name in this class.';
        seenNames.add(key);
      }
      const phoneErr = validatePhone(s.phone, false);
      if (phoneErr) nextErrors[`${i}-phone`] = phoneErr;
    });

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    const validRows = rows.filter((s) => s.name.trim());
    // Roll numbers stay as entered; only a missing one gets the next free number.
    let highestRoll = validRows.reduce((n, s) => Math.max(n, parseInt(s.roll, 10) || 0), 0);
    const resequenced = validRows.map((s) => (s.roll.trim() ? s : { ...s, roll: String(++highestRoll).padStart(2, '0') }));
    const attSheet = store.workbook.sheets.find((sh) => sh.name === 'Attendance');
    const byOriginal = (s: StudentRow) =>
      attSheet?.rows.find((r) => (s.sid && String(r[STUDENT_ID_COL] ?? '') === s.sid) || (s.origName && String(r.Student_Name ?? '').trim() === s.origName));
    const renames = resequenced.filter((s) => s.origName && s.origName !== s.name.trim()).map((s) => ({ from: s.origName, to: s.name.trim() }));

    const attendanceRows: Row[] = resequenced.map((s) => {
      // Preserve existing Status / Last_Updated / ID, found by ID (or original name), so a rename keeps them.
      const existing = byOriginal(s);
      return {
        Roll_No: s.roll,
        Student_Name: s.name.trim(),
        Parent_Phone: s.phone.trim(),
        Status: existing?.Status ?? '',
        Last_Updated: existing?.Last_Updated ?? '',
        [STUDENT_ID_COL]: s.sid || (existing?.[STUDENT_ID_COL] ?? null),
      };
    });

    const marksSheet = store.workbook.sheets.find((sh) => sh.name === 'Marks_PMR');
    const subjectCols = marksSheet
      ? marksSheet.columns.filter((c) => c !== 'Roll_No' && c !== 'Student_Name' && c !== 'Max_Marks')
      : ['Maths_UT2', 'Science_UT2', 'English_UT2'];
    const defaultMax = Number(marksSheet?.rows[0]?.Max_Marks) || 20;

    const marksRows: Row[] = resequenced.map((s) => {
      const existing = marksSheet?.rows.find((r) => String(r.Student_Name).trim() === (s.origName || s.name.trim()));
      const row: Row = {
        Roll_No: s.roll,
        Student_Name: s.name.trim(),
      };
      for (const col of subjectCols) row[col] = existing?.[col] ?? null;
      row.Max_Marks = existing?.Max_Marks ?? defaultMax;
      return row;
    });

    const updated = {
      ...store.workbook,
      sheets: store.workbook.sheets.map((sh) => {
        if (sh.name === 'Attendance') return { ...sh, rows: attendanceRows };
        if (sh.name === 'Marks_PMR') return { ...sh, rows: marksRows };
        return sh;
      }),
    };
    {
      const before = new Map(
        (store.workbook.sheets.find((sh) => sh.name === 'Attendance')?.rows ?? []).map((r) => [String(r.Student_Name ?? '').trim(), String(r.Parent_Phone ?? '')]),
      );
      const after = new Map(attendanceRows.map((r) => [String(r.Student_Name), String(r.Parent_Phone ?? '')]));
      const details: AuditDetail[] = [
        ...[...after.keys()].filter((n) => !before.has(n) && !renames.some((r) => r.to === n)).map((n) => ({ text: `Added ${n}`, student: n })),
        ...[...before.keys()].filter((n) => n && !after.has(n) && !renames.some((r) => r.from === n)).map((n) => ({ text: `Removed ${n}`, student: n })),
        ...[...after.entries()]
          .filter(([n, ph]) => before.has(n) && before.get(n) !== ph)
          .map(([n, ph]) => ({ text: `${n}: phone ${before.get(n) || '(empty)'} → ${ph || '(empty)'}`, student: n })),
      ];
      if (details.length > 0) logEvent('students_saved', `Updated the student list (${details.length} change${details.length === 1 ? '' : 's'})`, { classLabel: store.workbook.classLabel, details });
    }
    // A rename moves the student's whole history (all days), marks and reading checks to the new name.
    if (renames.length > 0) store.renameStudents(renames);
    store.loadUploadedWorkbook(updated, { audit: false });
    setDirty(false);
    store.showToast(`${resequenced.length} student${resequenced.length === 1 ? '' : 's'} saved.`, 'ok');
    onClose();
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-600">
          <span className="font-semibold text-slate-800">{rows.filter((r) => r.name.trim()).length}</span> students in Class{' '}
          <span className="font-semibold text-slate-800">{store.workbook.classLabel || '—'}</span>
        </p>
        <span className="text-xs text-slate-500">Roll numbers auto-assigned on save</span>
      </div>

      <div className="max-h-[46vh] overflow-y-auto space-y-2 pr-1">
        <div className="grid grid-cols-[2rem_1fr_8.5rem_2.75rem] gap-x-2 px-1 text-xs font-bold uppercase tracking-wide text-slate-600" aria-hidden>
          <span>#</span><span>Name</span><span>10-digit Phone</span><span />
        </div>
        {rows.map((s, i) => {
          const nameErr = errors[`${i}-name`];
          const phoneErr = errors[`${i}-phone`];
          return (
            <div key={s._id} className="space-y-1">
              <div className="grid grid-cols-[2rem_1fr_8.5rem_2.75rem] items-center gap-x-2">
                <span className="text-center text-xs font-bold text-slate-600">{String(i + 1).padStart(2, '0')}</span>
                <input
                  type="text"
                  value={s.name}
                  maxLength={60}
                  onChange={(e) => update(i, 'name', e.target.value)}
                  placeholder="Student name"
                  aria-label={`Name of student ${i + 1}`}
                  aria-invalid={!!nameErr}
                  className={`min-h-11 min-w-0 rounded-lg border-2 px-3 py-2 text-sm focus:outline-none ${
                    nameErr ? 'border-danger bg-danger-soft/30' : 'border-slate-300 focus:border-ink'
                  }`}
                />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={s.phone}
                  onChange={(e) => update(i, 'phone', e.target.value)}
                  placeholder="9876543210"
                  aria-label={`Parent phone for ${s.name.trim() || `student ${i + 1}`}, 10 digits`}
                  aria-invalid={!!phoneErr}
                  className={`min-h-11 min-w-0 rounded-lg border-2 px-3 py-2 text-sm focus:outline-none ${
                    phoneErr ? 'border-danger bg-danger-soft/30' : 'border-slate-300 focus:border-ink'
                  }`}
                />
                {confirmDeleteIdx === i ? (
                  <div className="flex gap-1">
                    <button type="button" onClick={() => removeStudent(i)}
                      className="icon-btn bg-danger text-xs font-bold text-white hover:bg-danger-dark"
                      title="Confirm delete">
                      <span aria-hidden>✓</span>
                      <span className="sr-only">Yes, remove {s.name.trim() || `student ${i + 1}`}</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteIdx(i)}
                    className="icon-btn text-slate-600 hover:bg-danger-soft hover:text-danger"
                    title="Remove student"
                  >
                    <Trash2 size={15} aria-hidden />
                    <span className="sr-only">Remove {s.name.trim() || `student ${i + 1}`}</span>
                  </button>
                )}
              </div>
              {(nameErr || phoneErr) && (
                <p className="pl-10 text-xs font-medium text-danger" role="alert">{nameErr || phoneErr}</p>
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {confirmDeleteIdx !== null && (
        <p className="text-xs text-danger font-medium flex items-center gap-1.5" role="status">
          <AlertTriangle size={13} aria-hidden /> Click ✓ to confirm removal of that student, or click elsewhere to cancel.
        </p>
      )}

      <button
        type="button"
        onClick={addStudent}
        className="btn-ghost w-full border border-dashed border-slate-300"
      >
        <Plus size={16} aria-hidden /> Add student
      </button>

      <div className="flex gap-2 border-t border-slate-200 pt-3">
        <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancel</button>
        <button
          type="button"
          onClick={handleSave}
          disabled={!dirty}
          className="btn-primary flex-1"
        >
          <Save size={16} aria-hidden /> Save changes
        </button>
      </div>
    </div>
  );
}

/* ─── Classes tab ───────────────────────────────────────────────── */

function ClassesTab({
  store,
  classList,
  activeClassLabel,
  onClose,
  onClassRenamed,
  onClassDeleted,
}: {
  store: ShikshaStore;
  classList: ClassMeta[];
  activeClassLabel: string;
  onClose: () => void;
  onClassRenamed?: (oldLabel: string, newLabel: string) => void;
  onClassDeleted?: (label: string) => void;
}) {
  const [newLabel, setNewLabel] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const handleSwitch = (label: string) => {
    store.switchClass(label);
    onClose();
  };

  const handleCreate = () => {
    const err = validateClassLabel(
      newLabel,
      classList.map((c) => c.label),
    );
    if (err) {
      setCreateError(err);
      return;
    }
    store.createClass(newLabel.trim());
    setNewLabel('');
    setCreateError(null);
    onClose();
  };

  const handleRename = (oldLabel: string) => {
    const label = editValue.trim();
    if (label === oldLabel) { setEditingLabel(null); setRenameError(null); return; }
    const err = validateClassLabel(
      label,
      classList.filter((c) => c.label !== oldLabel).map((c) => c.label),
    );
    if (err) {
      setRenameError(err);
      return;
    }
    store.renameClass(oldLabel, label);
    onClassRenamed?.(oldLabel, label);
    setEditingLabel(null);
    setRenameError(null);
  };

  const handleDelete = (label: string) => {
    store.deleteClass(label);
    onClassDeleted?.(label);
    setConfirmDelete(null);
    if (label === activeClassLabel) onClose();
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="text-sm text-slate-600">
        <span className="font-semibold text-slate-800">{classList.length}</span> class{classList.length === 1 ? '' : 'es'} saved on this device
      </p>

      <div className="max-h-[40vh] space-y-2 overflow-y-auto pr-1">
        {classList.length === 0 && (
          <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">No classes yet. Create one below.</p>
        )}
        {classList.map((cls) => {
          const isActive = cls.label === activeClassLabel;
          const isEditing = editingLabel === cls.label;
          const isConfirmingDelete = confirmDelete === cls.label;
          return (
            <div
              key={cls.label}
              className={`flex items-center gap-3 rounded-xl border-2 p-3 ${
                isActive ? 'border-ink bg-ink-soft/40' : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <GraduationCap size={18} className={isActive ? 'text-ink' : 'text-slate-500'} aria-hidden />
              <div className="min-w-0 flex-1">
                {isEditing ? (
                  <div className="space-y-1">
                    <div className="flex gap-2">
                      <input
                        autoFocus
                        type="text"
                        maxLength={20}
                        value={editValue}
                        onChange={(e) => { setEditValue(e.target.value); setRenameError(null); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleRename(cls.label); if (e.key === 'Escape') { e.preventDefault(); setEditingLabel(null); setRenameError(null); } }}
                        aria-label={`New name for Class ${cls.label}`}
                        aria-invalid={!!renameError}
                        className="h-11 min-w-0 flex-1 rounded-lg border-2 border-ink px-2 text-sm focus:outline-none"
                      />
                      <button type="button" onClick={() => handleRename(cls.label)} className="btn-primary px-3 text-xs">Save</button>
                      <button type="button" onClick={() => { setEditingLabel(null); setRenameError(null); }} className="btn-ghost px-2">
                        <X size={14} aria-hidden />
                        <span className="sr-only">Cancel rename</span>
                      </button>
                    </div>
                    {renameError && <p className="text-xs font-medium text-danger" role="alert">{renameError}</p>}
                  </div>
                ) : (
                  <>
                    <p className="font-bold text-slate-900">
                      Class {cls.label}
                      {isActive && <span className="ml-2 rounded-full bg-ink px-2 py-0.5 text-[10px] font-bold text-white">Active</span>}
                    </p>
                    <p className="text-xs text-slate-500">Created {new Date(cls.createdAt).toLocaleDateString('en-IN')}</p>
                  </>
                )}
              </div>
              {!isEditing && (
                <div className="flex shrink-0 items-center gap-1">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => handleSwitch(cls.label)}
                      className="inline-flex h-11 items-center gap-1 rounded-lg bg-ink-soft px-3 text-xs font-bold text-ink hover:bg-ink hover:text-white"
                      aria-label={`Switch to Class ${cls.label}`}
                    >
                      <CheckCircle2 size={13} aria-hidden /> Switch
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setEditingLabel(cls.label); setEditValue(cls.label); }}
                    className="icon-btn text-slate-600 hover:bg-slate-100 hover:text-slate-800"
                    title="Rename class"
                  >
                    <Pencil size={14} aria-hidden />
                    <span className="sr-only">Rename Class {cls.label}</span>
                  </button>
                  {isConfirmingDelete ? (
                    <div className="flex gap-1">
                      <button type="button" onClick={() => handleDelete(cls.label)}
                        aria-label={`Yes, delete Class ${cls.label}`}
                        className="h-11 rounded-lg bg-danger px-3 text-xs font-bold text-white hover:bg-danger-dark">
                        Delete
                      </button>
                      <button type="button" onClick={() => setConfirmDelete(null)} aria-label={`No, keep Class ${cls.label}`} className="btn-ghost px-3 text-xs">No</button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(cls.label)}
                      className="icon-btn text-slate-600 hover:bg-danger-soft hover:text-danger"
                      title="Delete class"
                    >
                      <Trash2 size={14} aria-hidden />
                      <span className="sr-only">Delete Class {cls.label}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="border-t border-slate-200 pt-3">
        <label htmlFor="new-class-name" className="mb-2 block text-sm font-bold text-slate-800">Create new class</label>
        <div className="flex gap-2">
          <input
            id="new-class-name"
            type="text"
            maxLength={20}
            value={newLabel}
            onChange={(e) => { setNewLabel(e.target.value); setCreateError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); }}
            placeholder="e.g. 7B, Class 9"
            aria-invalid={!!createError}
            className={`h-12 flex-1 rounded-lg border-2 px-3 text-sm focus:outline-none ${
              createError ? 'border-danger bg-danger-soft/30' : 'border-slate-300 focus:border-ink'
            }`}
          />
          <button
            type="button"
            onClick={handleCreate}
            disabled={!newLabel.trim()}
            className="btn-primary h-12 px-4"
          >
            <Plus size={16} aria-hidden /> Create
          </button>
        </div>
        {createError && <p className="mt-1 text-xs font-medium text-danger" role="alert">{createError}</p>}
      </div>

      <button type="button" onClick={onClose} className="btn-ghost w-full">Close</button>
    </div>
  );
}

/* ─── Subjects tab ──────────────────────────────────────────────── */

function SubjectsTab({ store, onClose }: { store: ShikshaStore; onClose: () => void }) {
  const marksSheet = store.workbook.sheets.find((s) => s.name === 'Marks_PMR');
  const initialSubjects = marksSheet
    ? marksSheet.columns.filter((c) => c !== 'Roll_No' && c !== 'Student_Name' && c !== 'Max_Marks')
    : ['Maths_UT2', 'Science_UT2', 'English_UT2'];
  const initialMax = Number(marksSheet?.rows[0]?.Max_Marks) || 20;

  const [subjects, setSubjects] = useState<string[]>(initialSubjects);
  const [maxMarks, setMaxMarks] = useState<string>(String(initialMax));
  const [newSubject, setNewSubject] = useState('');
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [maxError, setMaxError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const addSubject = () => {
    const err = validateSubjectName(newSubject, subjects);
    if (err) {
      setSubjectError(err);
      return;
    }
    const clean = newSubject.trim().replace(/\s+/g, '_');
    setSubjects((s) => [...s, clean]);
    setNewSubject('');
    setSubjectError(null);
    setDirty(true);
  };

  const removeSubject = (sub: string) => {
    setSubjects((s) => s.filter((x) => x !== sub));
    setDirty(true);
  };

  const handleSave = () => {
    const err = validateMaxMarks(maxMarks);
    if (err) {
      setMaxError(err);
      return;
    }
    store.updateMarksSchema(subjects, Number(maxMarks));
    setMaxError(null);
    setDirty(false);
    onClose();
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="text-sm text-slate-600">
        Customize the subject columns and maximum marks for <span className="font-semibold text-slate-800">Marks_PMR</span>.
      </p>

      <div>
        <label htmlFor="max-marks" className="label">Maximum marks per test (1–1000)</label>
        <input
          id="max-marks"
          type="number"
          min={1}
          max={1000}
          value={maxMarks}
          onChange={(e) => { setMaxMarks(e.target.value); setMaxError(null); setDirty(true); }}
          aria-invalid={!!maxError}
          className={`mt-1 h-11 w-32 rounded-lg border-2 px-3 text-sm font-bold focus:outline-none ${
            maxError ? 'border-danger bg-danger-soft/30' : 'border-slate-300 focus:border-ink'
          }`}
        />
        {maxError && <p className="mt-1 text-xs font-medium text-danger" role="alert">{maxError}</p>}
      </div>

      <div>
        <p className="label mb-1.5">Subjects ({subjects.length})</p>
        <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
          {subjects.map((sub) => (
            <div key={sub} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <span className="text-sm font-semibold text-slate-800">{sub}</span>
              <button
                type="button"
                onClick={() => removeSubject(sub)}
                disabled={subjects.length <= 1}
                className="icon-btn -my-1 -mr-2 text-slate-600 hover:bg-danger-soft hover:text-danger disabled:opacity-30"
                title="Remove subject"
              >
                <Trash2 size={14} aria-hidden />
                <span className="sr-only">Remove subject {sub}</span>
              </button>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="flex gap-2">
          <input
            type="text"
            maxLength={30}
            value={newSubject}
            onChange={(e) => { setNewSubject(e.target.value); setSubjectError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') addSubject(); }}
            placeholder="e.g. Hindi_UT2, Social_UT2"
            aria-label="New subject name"
            aria-invalid={!!subjectError}
            className={`h-11 flex-1 rounded-lg border-2 px-3 text-sm focus:outline-none ${
              subjectError ? 'border-danger bg-danger-soft/30' : 'border-slate-300 focus:border-ink'
            }`}
          />
          <button type="button" onClick={addSubject} disabled={!newSubject.trim()} className="btn-ghost h-11 border border-slate-300 px-4">
            <Plus size={16} aria-hidden /> Add
          </button>
        </div>
        {subjectError && <p className="mt-1 text-xs font-medium text-danger" role="alert">{subjectError}</p>}
      </div>

      <div className="flex gap-2 border-t border-slate-200 pt-3">
        <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancel</button>
        <button type="button" onClick={handleSave} disabled={!dirty} className="btn-primary flex-1">
          <Save size={16} aria-hidden /> Save subjects
        </button>
      </div>
    </div>
  );
}

/* ─── Sheets & Columns tab ──────────────────────────────────────── */

const CORE_SHEETS = new Set(['Attendance', 'MDM_Log', 'Marks_PMR', 'Daily_Diary']);

function SheetsTab({ store, onClose }: { store: ShikshaStore; onClose: () => void }) {
  const [selectedSheet, setSelectedSheet] = useState(store.workbook.sheets[0]?.name ?? '');
  const [newSheetName, setNewSheetName] = useState('');
  const [newSheetCols, setNewSheetCols] = useState('Date, Student_Name, Notes');
  const [newColName, setNewColName] = useState('');

  const activeSheet = store.workbook.sheets.find((s) => s.name === selectedSheet) ?? store.workbook.sheets[0];

  const handleAddSheet = () => {
    if (!newSheetName.trim()) return;
    const cols = newSheetCols
      .split(',')
      .map((c) => c.trim().replace(/\s+/g, '_'))
      .filter(Boolean);
    store.addSheet(newSheetName, cols);
    setSelectedSheet(newSheetName.trim().replace(/\s+/g, '_'));
    setNewSheetName('');
  };

  /** Deleting a filled column or tab cannot be undone: ask first, and only when something would be lost (SF-28). */
  const [pending, setPending] = useState<(DeleteQuestion & { confirmLabel: string; run: () => void }) | null>(null);
  const ask = (q: DeleteQuestion | null, confirmLabel: string, run: () => void): void => {
    if (q) setPending({ ...q, confirmLabel, run });
    else run();
  };

  const handleAddCol = () => {
    if (!activeSheet || !newColName.trim()) return;
    store.addColumnToSheet(activeSheet.name, newColName);
    setNewColName('');
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="text-sm text-slate-600">
        Create custom tabs (e.g. Fees, PTM_Notes) or add/remove columns on any sheet.
      </p>

      {/* Existing sheets & columns */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="sheet-select" className="label">Inspect / Edit Tab Columns</label>
          {activeSheet && !CORE_SHEETS.has(activeSheet.name) && (
            <button
              type="button"
              onClick={() => ask(deleteTabWarning(activeSheet), 'Delete tab', () => store.deleteSheet(activeSheet.name))}
              className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-danger hover:bg-danger-soft"
            >
              <Trash2 size={13} aria-hidden /> Delete tab
            </button>
          )}
        </div>
        <select
          id="sheet-select"
          value={activeSheet?.name ?? ''}
          onChange={(e) => setSelectedSheet(e.target.value)}
          className="h-11 w-full rounded-lg border-2 border-slate-300 bg-white px-2.5 text-sm font-semibold focus:border-ink"
        >
          {store.workbook.sheets.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name} ({s.columns.length} columns · {s.rows.length} rows)
            </option>
          ))}
        </select>

        {activeSheet && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-x-1.5 gap-y-2.5">
              {activeSheet.columns.map((col) => (
                <span
                  key={col}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700"
                >
                  {col}
                  {activeSheet.columns.length > 1 && (
                    <button
                      type="button"
                      onClick={() => ask(coreColumns(activeSheet).includes(col) ? null : removeColumnWarning(activeSheet, col), 'Remove column', () => store.removeColumnFromSheet(activeSheet.name, col))}
                      className="tap-pad -mr-1 inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-600 hover:bg-danger-soft hover:text-danger"
                      title={`Remove column ${col}`}
                    >
                      <X size={14} aria-hidden />
                      <span className="sr-only">Remove column {col}</span>
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={30}
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleAddCol(); }}
                placeholder="New column name…"
                aria-label={`New column name for ${activeSheet.name}`}
                className="h-11 min-w-0 flex-1 rounded-lg border-2 border-slate-300 bg-white px-3 text-sm focus:border-ink focus:outline-none"
              />
              <button type="button" onClick={handleAddCol} disabled={!newColName.trim()} className="btn-ghost px-3 text-xs">
                <Plus size={14} aria-hidden /> Add col
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create custom sheet */}
      <div className="space-y-2 border-t border-slate-200 pt-3">
        <p className="text-sm font-bold text-slate-800">Create new tab</p>
        <input
          type="text"
          maxLength={25}
          value={newSheetName}
          onChange={(e) => setNewSheetName(e.target.value)}
          placeholder="Tab name (e.g. Fees, Scholarships)"
          aria-label="Name of the new tab"
          className="h-11 w-full rounded-lg border-2 border-slate-300 px-3 text-sm focus:border-ink focus:outline-none"
        />
        <input
          type="text"
          value={newSheetCols}
          onChange={(e) => setNewSheetCols(e.target.value)}
          placeholder="Comma-separated columns (e.g. Date, Student_Name, Amount)"
          aria-label="Columns of the new tab, separated by commas"
          className="h-11 w-full rounded-lg border-2 border-slate-300 px-3 text-sm focus:border-ink focus:outline-none"
        />
        <button
          type="button"
          onClick={handleAddSheet}
          disabled={!newSheetName.trim()}
          className="btn-primary w-full"
        >
          <Plus size={16} aria-hidden /> Create tab
        </button>
      </div>

      <button type="button" onClick={onClose} className="btn-ghost w-full">Close</button>
      <ConfirmDialog
        open={pending !== null}
        title={pending?.title ?? ''}
        body={pending?.body ?? ''}
        confirmLabel={pending?.confirmLabel ?? 'Delete'}
        tone="danger"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          pending?.run();
          setPending(null);
        }}
      />
    </div>
  );
}

/* ─── ManageModal shell ─────────────────────────────────────────── */

export function ManageModal({
  open,
  initialTab = 'students',
  store,
  classList,
  activeClassLabel,
  onClose,
  canManageClasses = true,
  onClassRenamed,
  onClassDeleted,
}: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);

  useEffect(() => {
    if (!open) return undefined;
    setTab(initialTab === 'classes' && !canManageClasses ? 'students' : initialTab);
    return undefined;
  }, [open, initialTab, canManageClasses]);
  const dialogRef = useModalFocus<HTMLDivElement>(open, onClose);

  if (!open) return null;

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'students', label: 'Students', icon: <Users size={16} aria-hidden /> },
    { id: 'subjects', label: 'Subjects', icon: <BookMarked size={16} aria-hidden /> },
    { id: 'sheets', label: 'Tabs & Cols', icon: <Columns3 size={16} aria-hidden /> },
    ...(canManageClasses ? [{ id: 'classes' as const, label: 'Classes', icon: <BookOpen size={16} aria-hidden /> }] : []),
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Manage classes and students"
        className="max-h-[94dvh] w-full max-w-xl animate-slideUp overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="sticky top-0 flex shrink-0 items-center justify-between bg-ink px-4 py-2 text-white">
          <h2 className="text-lg font-bold">Manage</h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-12 w-12 items-center justify-center rounded-lg hover:bg-white/20"
          >
            <X size={20} aria-hidden />
            <span className="sr-only">Close</span>
          </button>
        </header>

        {/* Tabs */}
        <div className="scrollbar-thin flex shrink-0 overflow-x-auto border-b border-slate-200 bg-slate-50 px-2 pt-2 sm:px-4" role="tablist" aria-label="What to manage">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg border border-b-0 px-3 text-sm font-bold mr-1 sm:gap-2 sm:px-4 ${
                tab === t.id
                  ? 'border-slate-300 bg-white text-ink'
                  : 'border-transparent text-slate-600 hover:text-slate-800'
              }`}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {tab === 'students' && <StudentsTab store={store} onClose={onClose} />}
          {tab === 'subjects' && <SubjectsTab store={store} onClose={onClose} />}
          {tab === 'sheets' && <SheetsTab store={store} onClose={onClose} />}
          {tab === 'classes' && canManageClasses && (
            <ClassesTab
              store={store}
              classList={classList}
              activeClassLabel={activeClassLabel}
              onClose={onClose}
              onClassRenamed={onClassRenamed}
              onClassDeleted={onClassDeleted}
            />
          )}
        </div>
      </div>
    </div>
  );
}
