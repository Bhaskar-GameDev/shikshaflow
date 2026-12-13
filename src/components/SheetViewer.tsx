import { STUDENT_ID_COL } from '../lib/students';
import { classifyStatus, type DayStatus } from '../lib/dayAttendance';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, CalendarDays, CheckCheck, Download, Eye, MessageSquareText, Pencil, Plus, Search, Table2, Trash2, Utensils, X } from 'lucide-react';
import { ROLE_LABEL, coreColumns, inspectWorkbook, type Mutation } from '../agent';
import { sanitizePhoneInput, validateCellEdit } from '../lib/validation';
import { deleteRowWarning, markAllPresentImpact, removeColumnWarning, type DeleteQuestion } from '../lib/confirmText';
import { normalizeDateCell, toISODate } from '../lib/dates';
import { smsWaiting } from '../lib/smsQueue';
import type { ShikshaStore } from '../store/useShikshaStore';
import { REPORTS_TAB, SMS_TAB, cellKey, type CellValue, type SheetData } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { ReportsPanel } from './ReportsPanel';
import { SmsExportsPanel } from './SmsExportsPanel';

function ValueView({ value }: { value: CellValue }) {
  if (value === null || value === '') return <span className="text-slate-500" aria-label="empty">—</span>;
  const text = String(value);
  if (/^(present|p)$/i.test(text)) {
    return <span className="rounded-full bg-confirm-soft px-2.5 py-0.5 text-xs font-bold text-confirm-dark">{text}</span>;
  }
  if (/^(absent|a)$/i.test(text)) {
    return <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-bold text-danger-dark">{text}</span>;
  }
  if (/^ab$/i.test(text)) {
    return <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-bold text-warn-dark">{text}</span>;
  }
  return <>{text}</>;
}

interface GridProps {
  sheet: SheetData;
  statusColumn?: string;
  nameColumn?: string;
  staged: Mutation[];
  highlight: ShikshaStore['highlight'];
  visibleIndices: number[];
  /** Date-kept tab shown latest-day-first: new (ghost) rows then belong on top too. */
  newestFirst: boolean;
  onUpdateCell: (rowIndex: number, column: string, value: string) => void;
  onToggleAttendance: (rowIndex: number, status: DayStatus) => void;
  onDeleteRow: (rowIndex: number) => void;
  onAddColumn: (name: string) => void;
  onRenameColumn: (oldCol: string, newCol: string) => void;
  onRemoveColumn: (col: string) => void;
  onValidationError: (msg: string) => void;
}

/**
 * memo: the grid is the heaviest part of the screen (hundreds of cells), and the app re-renders on
 * every toast, sync tick and voice-state change. With stable props (see SheetViewer's useCallback
 * handlers) those unrelated updates no longer re-draw it; a register, preview or highlight change
 * still does, because those props are rebuilt then.
 */
const SheetGrid = memo(function SheetGrid({
  sheet,
  statusColumn,
  nameColumn,
  staged,
  highlight,
  visibleIndices,
  newestFirst,
  onUpdateCell,
  onToggleAttendance,
  onDeleteRow,
  onAddColumn,
  onRenameColumn,
  onRemoveColumn,
  onValidationError,
}: GridProps) {
  const firstChange = useRef<HTMLTableCellElement | null>(null);
  const [editing, setEditing] = useState<{ row: number; col: string; val: string } | null>(null);
  const [renamingCol, setRenamingCol] = useState<{ col: string; val: string } | null>(null);
  const [addingCol, setAddingCol] = useState(false);
  const [newColVal, setNewColVal] = useState('');
  const stagedByCell = useMemo(() => {
    const map = new Map<string, Mutation>();
    for (const m of staged) map.set(`${m.rowIndex}|${m.column}`, m);
    return map;
  }, [staged]);
  const ghostRows = useMemo(
    () => [...new Set(staged.filter((m) => m.isNewRow).map((m) => m.rowIndex))].sort((a, b) => a - b),
    [staged],
  );

  // Bring the first committed / staged cell into view so the teacher sees what changed.
  const focusKey = `${highlight?.nonce ?? 0}|${staged.map((m) => m.id).join(',')}`;
  useEffect(() => {
    // Deferred one beat: on phones the Live Sheet panel becomes visible just after a commit.
    const id = window.setTimeout(() => {
      firstChange.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }, 80);
    return () => window.clearTimeout(id);
  }, [focusKey]);

  const commitEdit = () => {
    if (!editing) return;
    const err = validateCellEdit(sheet.name, editing.col, editing.val, sheet.rows[editing.row]);
    if (err) {
      onValidationError(err);
      setEditing(null);
      return;
    }
    onUpdateCell(editing.row, editing.col, editing.val);
    setEditing(null);
  };

  let firstAssigned = false;
  const renderRow = (rowIndex: number, isGhost: boolean) => (
    <tr key={rowIndex} className={isGhost ? 'bg-warn-soft/40' : 'group even:bg-slate-50/70'}>
      <td className="sticky left-0 z-[1] border-b border-r border-slate-200 bg-slate-100 px-2 py-2 text-center text-xs font-semibold text-slate-600">
        {isGhost ? (
          '+'
        ) : (
          <div className="flex items-center justify-center gap-1">
            <span>{rowIndex + 1}</span>
            <button
              type="button"
              onClick={() => onDeleteRow(rowIndex)}
              className="tap-pad inline-flex h-6 w-6 items-center justify-center rounded text-slate-600 hover:bg-danger-soft hover:text-danger lg:hidden lg:h-5 lg:w-5 lg:group-hover:inline-flex"
              title="Delete row"
            >
              <Trash2 size={12} aria-hidden />
              <span className="sr-only">Delete row {rowIndex + 1}</span>
            </button>
          </div>
        )}
      </td>
      {sheet.columns.map((column) => {
        const pending = stagedByCell.get(`${rowIndex}|${column}`);
        const flash = highlight?.keys[cellKey(sheet.name, rowIndex, column)];
        const value = isGhost ? null : (sheet.rows[rowIndex][column] ?? null);
        const attendanceCell = column === statusColumn && !isGhost;
        const status = attendanceCell ? classifyStatus(value) : '';
        const student = attendanceCell ? String(sheet.rows[rowIndex][nameColumn ?? 'Student_Name'] || `row ${rowIndex + 1}`) : '';
        const isFirst = !firstAssigned && (!!pending || !!flash);
        if (isFirst) firstAssigned = true;
        const isEditingHere = !isGhost && !pending && editing?.row === rowIndex && editing?.col === column;
        return (
          <td
            key={`${column}-${flash ? highlight?.nonce : 's'}`}
            ref={isFirst ? firstChange : undefined}
            onClick={() => {
              if (!isGhost && !pending && !isEditingHere) {
                setEditing({ row: rowIndex, col: column, val: value === null ? '' : String(value) });
              }
            }}
            title={!isGhost && !pending ? 'Click to edit' : undefined}
            className={`whitespace-nowrap border-b border-slate-200 px-3 py-2 text-sm ${
              !isGhost && !pending ? 'cursor-pointer hover:bg-indigo-50/50' : ''
            } ${
              pending
                ? pending.flag
                  ? 'bg-warn-soft outline outline-2 -outline-offset-2 outline-warn'
                  : 'bg-amber-50 outline-dashed outline-2 -outline-offset-2 outline-amber-400'
                : flash
                  ? highlight?.tone === 'undo'
                    ? 'animate-cellUndo'
                    : 'animate-cellCommit'
                  : ''
            }`}
          >
            {isEditingHere ? (
              <input
                autoFocus
                type={column === 'Parent_Phone' ? 'tel' : 'text'}
                inputMode={column === 'Parent_Phone' ? 'numeric' : undefined}
                maxLength={column === 'Parent_Phone' ? 10 : undefined}
                value={editing.val}
                onChange={(e) => {
                  const v = column === 'Parent_Phone' ? sanitizePhoneInput(e.target.value) : e.target.value;
                  setEditing({ ...editing, val: v });
                }}
                onBlur={commitEdit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitEdit();
                  if (e.key === 'Escape') {
                    // preventDefault: Escape cancels this edit only, it must not also close the panel or dialog around the grid.
                    e.preventDefault();
                    setEditing(null);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                aria-label={`${column}, row ${rowIndex + 1}`}
                className="w-full min-w-[5rem] rounded border-2 border-ink bg-white px-2 py-0.5 text-sm font-medium focus:outline-none"
              />
            ) : pending ? (
              <span className="inline-flex items-center gap-1.5">
                {!isGhost && value !== null && value !== '' && (
                  <span className="text-slate-600 line-through">{String(value)}</span>
                )}
                <span className="font-bold text-amber-800">
                  <ValueView value={pending.newValue} />
                </span>
              </span>
            ) : attendanceCell ? (
              <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => onToggleAttendance(rowIndex, 'Present')}
                  aria-pressed={status === 'Present'}
                  aria-label={`Mark ${student} Present`}
                  className={`tap-pad rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors ${
                    status === 'Present'
                      ? 'bg-confirm text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-confirm-soft hover:text-confirm-dark'
                  }`}
                  title="Mark Present"
                >
                  Present
                </button>
                <button
                  type="button"
                  onClick={() => onToggleAttendance(rowIndex, 'Absent')}
                  aria-pressed={status === 'Absent'}
                  aria-label={`Mark ${student} Absent`}
                  className={`tap-pad rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors ${
                    status === 'Absent'
                      ? 'bg-danger text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-danger-soft hover:text-danger-dark'
                  }`}
                  title="Mark Absent"
                >
                  Absent
                </button>
                {status !== '' && (
                  <button
                    type="button"
                    className="min-h-11 px-1 text-xs font-semibold text-slate-600 underline hover:text-ink lg:min-h-0"
                    aria-label={`Clear mark for ${student}`}
                    onClick={() => onToggleAttendance(rowIndex, '')}
                  >
                    Clear mark
                  </button>
                )}
              </div>
            ) : (
              <ValueView value={value} />
            )}
          </td>
        );
      })}
    </tr>
  );

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-auto">
      <table className="min-w-full border-separate border-spacing-0">
        <caption className="sr-only">{sheet.name}</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 top-0 z-[3] w-10 border-b border-r border-slate-300 bg-slate-200 px-2 py-2 text-xs text-slate-700">
              <span aria-hidden>#</span>
              <span className="sr-only">Row number</span>
            </th>
            {sheet.columns.map((c) => (
              <th
                key={c}
                scope="col"
                className="group sticky top-0 z-[2] whitespace-nowrap border-b border-slate-300 bg-slate-200 px-3 py-2 text-left text-xs font-bold uppercase tracking-wide text-slate-700"
              >
                {renamingCol?.col === c ? (
                  <input
                    autoFocus
                    type="text"
                    maxLength={30}
                    value={renamingCol.val}
                    onChange={(e) => setRenamingCol({ col: c, val: e.target.value })}
                    onBlur={() => {
                      if (renamingCol.val.trim() && renamingCol.val.trim() !== c) {
                        onRenameColumn(c, renamingCol.val);
                      }
                      setRenamingCol(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        if (renamingCol.val.trim() && renamingCol.val.trim() !== c) {
                          onRenameColumn(c, renamingCol.val);
                        }
                        setRenamingCol(null);
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setRenamingCol(null);
                      }
                    }}
                    aria-label={`New name for column ${c}`}
                    className="w-28 rounded border-2 border-ink bg-white px-1.5 py-0.5 text-xs font-bold normal-case text-slate-900 focus:outline-none"
                  />
                ) : (
                  <div className="inline-flex items-center gap-1.5">
                    <span>{c}</span>
                    <span className="inline-flex items-center gap-0.5 transition-opacity lg:opacity-0 lg:focus-within:opacity-100 lg:group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => setRenamingCol({ col: c, val: c })}
                        className="tap-pad inline-flex h-7 w-7 items-center justify-center rounded text-slate-700 hover:bg-slate-300/70 hover:text-ink lg:h-auto lg:w-auto lg:p-0.5"
                        title={`Rename column ${c}`}
                      >
                        <Pencil size={11} aria-hidden />
                        <span className="sr-only">Rename {c}</span>
                      </button>
                      {sheet.columns.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onRemoveColumn(c)}
                          className="tap-pad inline-flex h-7 w-7 items-center justify-center rounded text-slate-700 hover:bg-danger-soft hover:text-danger lg:h-auto lg:w-auto lg:p-0.5"
                          title={`Remove column ${c}`}
                        >
                          <X size={12} aria-hidden />
                          <span className="sr-only">Remove {c}</span>
                        </button>
                      )}
                    </span>
                  </div>
                )}
              </th>
            ))}
            <th
              scope="col"
              className="sticky top-0 z-[2] whitespace-nowrap border-b border-slate-300 bg-slate-200 px-2 py-1.5 text-left text-xs font-bold text-slate-600"
            >
              {addingCol ? (
                <input
                  autoFocus
                  type="text"
                  maxLength={30}
                  value={newColVal}
                  onChange={(e) => setNewColVal(e.target.value)}
                  placeholder="Col name…"
                  onBlur={() => {
                    if (newColVal.trim()) onAddColumn(newColVal);
                    setNewColVal('');
                    setAddingCol(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      if (newColVal.trim()) onAddColumn(newColVal);
                      setNewColVal('');
                      setAddingCol(false);
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setNewColVal('');
                      setAddingCol(false);
                    }
                  }}
                  aria-label="Name of the new column"
                  className="w-28 rounded border-2 border-ink bg-white px-2 py-0.5 text-xs font-semibold text-slate-900 focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingCol(true)}
                  className="tap-pad inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold text-ink hover:bg-slate-300/70"
                  title="Add a new column to this table"
                >
                  <Plus size={12} aria-hidden /> Col
                </button>
              )}
            </th>
          </tr>
        </thead>
        <tbody>
          {newestFirst && ghostRows.map((i) => renderRow(i, true))}
          {visibleIndices.map((i) => renderRow(i, false))}
          {!newestFirst && ghostRows.map((i) => renderRow(i, true))}
        </tbody>
      </table>
      {sheet.rows.length === 0 && ghostRows.length === 0 && (
        <p className="p-6 text-center text-sm text-slate-500">This tab has headers but no rows yet.</p>
      )}
      {sheet.rows.length > 0 && visibleIndices.length === 0 && ghostRows.length === 0 && (
        <p className="p-6 text-center text-sm text-slate-500">No matching rows found for your filter.</p>
      )}
    </div>
  );
});

/** Right column: the live multi-tab workbook, with staged edits previewed in place and commits pulsed in emerald. */
export function SheetViewer({ store, onRequestReset }: { store: ShikshaStore; onRequestReset: (() => void) | null }) {
  const { workbook, plan, highlight, smsQueue, attendanceDate } = store;
  const schema = useMemo(() => inspectWorkbook(workbook), [workbook]);
  const tabNames = [...workbook.sheets.map((s) => s.name), SMS_TAB, REPORTS_TAB];
  const active = tabNames.includes(store.activeTab) ? store.activeTab : tabNames[0];
  const attendanceCols = schema.attendance?.name === active ? schema.attendance.cols : undefined;
  const statusColumn = attendanceCols?.status;
  const stored = workbook.sheets.find((s) => s.name === active);
  // The permanent Student_ID is bookkeeping, not something a teacher edits: keep it off the grid.
  // useMemo keeps the grid's `sheet` prop identity stable across unrelated re-renders (memo above).
  const sheet = useMemo(
    () => (stored && stored.columns.includes(STUDENT_ID_COL) ? { ...stored, columns: stored.columns.filter((c) => c !== STUDENT_ID_COL) } : stored),
    [stored],
  );
  const stagedHere = useMemo(() => (plan ? plan.mutations.filter((m) => m.sheet === active) : []), [plan, active]);
  const role = schema.sheets.find((s) => s.name === active)?.role ?? 'unknown';

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'present' | 'absent' | 'unmarked'>('all');
  /** The question shown before "Mark all Present" overwrites absences that are already recorded (SF-28). */
  const [bulkPresent, setBulkPresent] = useState<string | null>(null);
  /** Row and column deletes cannot be undone, and on a phone their buttons are always in reach: ask when data would go (SF-28). */
  const [pendingDelete, setPendingDelete] = useState<(DeleteQuestion & { confirmLabel: string; run: () => void }) | null>(null);
  // Stable handlers (useCallback) so the memoized grid below only re-draws when its data changes.
  const { updateCell, toggleAttendanceStatus, deleteSheetRow, addColumnToSheet, renameColumnInSheet, removeColumnFromSheet, showToast } = store;
  const requestDeleteRow = useCallback(
    (row: number): void => {
      const q = deleteRowWarning(active, workbook.sheets.find((s) => s.name === active)?.rows[row], row);
      if (q) setPendingDelete({ ...q, confirmLabel: 'Delete row', run: () => deleteSheetRow(active, row) });
      else deleteSheetRow(active, row);
    },
    [active, workbook.sheets, deleteSheetRow],
  );
  const requestRemoveColumn = useCallback(
    (col: string): void => {
      const target = workbook.sheets.find((s) => s.name === active);
      // A core column (name, status, date…) is refused by the store with its own message: no question first.
      const q = target && !coreColumns(target).includes(col) ? removeColumnWarning(target, col) : null;
      if (q) setPendingDelete({ ...q, confirmLabel: 'Remove column', run: () => removeColumnFromSheet(active, col) });
      else removeColumnFromSheet(active, col);
    },
    [active, workbook.sheets, removeColumnFromSheet],
  );
  const onUpdateCell = useCallback((row: number, col: string, val: string) => updateCell(active, row, col, val), [updateCell, active]);
  const onAddColumn = useCallback((name: string) => addColumnToSheet(active, name), [addColumnToSheet, active]);
  const onRenameColumn = useCallback((oldCol: string, newCol: string) => renameColumnInSheet(active, oldCol, newCol), [renameColumnInSheet, active]);
  const onValidationError = useCallback((msg: string) => showToast(msg, 'warn'), [showToast]);
  const requestMarkAllPresent = (): void => {
    const rows = workbook.sheets.find((s) => s.name === 'Attendance')?.rows ?? [];
    const day = attendanceDate === toISODate(new Date()) ? 'today' : attendanceDate.split('-').reverse().join('-');
    const impact = markAllPresentImpact(rows, day);
    // Nobody is Absent: the button only fills in unmarked students, which is what it is for.
    if (impact) setBulkPresent(impact.body);
    else store.markAllPresent();
  };

  useEffect(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setBulkPresent(null);
    setPendingDelete(null);
  }, [active]);

  const dateCol = schema.sheets.find((s) => s.name === active)?.cols.date;
  /** Row order for display; newestFirst is true when a date-kept tab was sorted latest-day-on-top. */
  const { visibleIndices, newestFirst } = useMemo(() => {
    if (!sheet) return { visibleIndices: [] as number[], newestFirst: false };
    const q = searchQuery.trim().toLowerCase();
    const out: number[] = [];
    sheet.rows.forEach((row, idx) => {
      if (statusColumn && statusFilter !== 'all') {
        const status = classifyStatus(row[statusColumn]).toLowerCase() || 'unmarked';
        if (statusFilter !== status) return;
      }
      if (q) {
        const matches = sheet.columns.some((col) => String(row[col] ?? '').toLowerCase().includes(q));
        if (!matches) return;
      }
      out.push(idx);
    });
    // A tab kept day by day (MDM log, diary) reads newest entry first, so today is at the top.
    // A roster tab (Attendance) has one date for every row and keeps its register order.
    if (dateCol) {
      const keys = new Map<number, string | null>();
      for (const i of out) keys.set(i, normalizeDateCell(sheet.rows[i][dateCol] ?? null));
      if (new Set([...keys.values()].filter(Boolean)).size > 1) {
        out.sort((a, b) => {
          const ka = keys.get(a) ?? null;
          const kb = keys.get(b) ?? null;
          if (ka === kb) return a - b; // the same day keeps its written order
          if (ka === null) return 1; // rows without a readable date sink to the bottom
          if (kb === null) return -1;
          return ka > kb ? -1 : 1;
        });
        return { visibleIndices: out, newestFirst: true };
      }
    }
    return { visibleIndices: out, newestFirst: false };
  }, [sheet, searchQuery, statusFilter, dateCol, statusColumn]);

  const stagedCount = (name: string): number => {
    if (!plan) return 0;
    return name === SMS_TAB ? plan.smsDrafts.length : plan.mutations.filter((m) => m.sheet === name).length;
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="scrollbar-thin flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 bg-slate-100 px-2 pt-2" role="tablist" aria-label="Workbook tabs">
        {tabNames.map((name) => {
          const selected = name === active;
          const pending = stagedCount(name);
          // Drafts plus messages opened in the SMS app but not confirmed: both still need the teacher (SF-40).
          const queued = name === SMS_TAB ? smsWaiting(smsQueue) : 0;
          return (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => store.setActiveTab(name)}
              className={`inline-flex min-h-12 shrink-0 items-center gap-2 rounded-t-lg border border-b-0 px-4 text-sm font-bold ${
                selected ? 'border-slate-300 bg-white text-ink' : 'border-transparent text-slate-600 hover:bg-slate-200'
              }`}
            >
              {name === SMS_TAB ? (
                <MessageSquareText size={16} aria-hidden />
              ) : name === REPORTS_TAB ? (
                <BarChart3 size={16} aria-hidden />
              ) : (
                <Table2 size={16} aria-hidden />
              )}
              {name}
              {pending > 0 && (
                <span className="rounded-full bg-warn px-2 py-0.5 text-[11px] font-bold text-white" title={`${pending} staged`}>
                  {pending} staged
                </span>
              )}
              {pending === 0 && queued > 0 && (
                <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-bold text-white">{queued}</span>
              )}
            </button>
          );
        })}
      </div>

      {sheet ? (
        <div role="tabpanel" aria-label={sheet.name} className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs text-slate-600">
              <span>
                <span className="font-bold text-slate-800">{ROLE_LABEL[role]}</span> · {sheet.rows.length} rows ·{' '}
                {sheet.columns.length} cols
              </span>
              {sheet.name === 'Attendance' && (
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 lg:py-1">
                  <CalendarDays size={13} className="text-ink" aria-hidden />
                  <input
                    type="date"
                    value={attendanceDate}
                    max={toISODate(new Date())}
                    onChange={(e) => { if (e.target.value && e.target.value <= toISODate(new Date())) store.selectAttendanceDate(e.target.value); }}
                    className="h-11 bg-transparent text-xs font-bold text-slate-800 focus:outline-none lg:h-auto"
                    aria-label="Attendance date"
                  />
                </label>
              )}
              {statusColumn && sheet.rows.length > 0 && (() => {
                const present = sheet.rows.filter((r) => classifyStatus(r[statusColumn]) === 'Present').length;
                const absent = sheet.rows.filter((r) => classifyStatus(r[statusColumn]) === 'Absent').length;
                return (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="rounded-full bg-confirm-soft px-2 py-0.5 font-bold text-confirm-dark">{present} Present</span>
                    <span className="rounded-full bg-danger-soft px-2 py-0.5 font-bold text-danger-dark">{absent} Absent</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-600">{sheet.rows.length - present - absent} Unmarked</span>
                  </span>
                );
              })()}
              {stagedHere.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800 outline-dashed outline-1 outline-amber-400">
                  <Eye size={12} aria-hidden />
                  {stagedHere.length} staged cell{stagedHere.length === 1 ? '' : 's'} previewed
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {sheet.name === 'Attendance' && sheet.rows.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost px-3 text-xs text-confirm-dark hover:bg-confirm-soft/60 lg:min-h-9"
                  onClick={requestMarkAllPresent}
                  title="Mark every student Present"
                >
                  <CheckCheck size={15} aria-hidden />
                  Mark all Present
                </button>
              )}
              {(sheet.name === 'Attendance' || sheet.name === 'MDM_Log') && (
                <button
                  type="button"
                  className="btn-ghost px-3 text-xs text-ink hover:bg-ink-soft/60 lg:min-h-9"
                  onClick={store.syncMdmFromAttendance}
                  title="Auto-fill today's MDM_Log from Attendance Present count"
                >
                  <Utensils size={14} aria-hidden />
                  Sync MDM
                </button>
              )}
              <button type="button" className="btn-ghost px-3 text-xs lg:min-h-9" onClick={() => store.addSheetRow(sheet.name)}>
                <Plus size={15} aria-hidden />
                Add row
              </button>
              <button type="button" className="btn-ghost px-3 text-xs lg:min-h-9" onClick={() => store.exportCsv(sheet.name)}>
                <Download size={15} aria-hidden />
                Export .csv
              </button>
            </div>
          </div>
          {sheet.rows.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5">
              <div className="relative min-w-[10rem] flex-1 max-w-xs">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search ${sheet.name}…`}
                  aria-label={`Search ${sheet.name}`}
                  className="h-11 w-full rounded-lg border border-slate-300 bg-slate-50 pl-8 pr-9 text-sm focus:border-ink focus:bg-white focus:outline-none lg:h-8 lg:pr-7 lg:text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="tap-pad absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-600 hover:text-slate-900 lg:p-0.5"
                    title="Clear search"
                  >
                    <X size={12} aria-hidden />
                    <span className="sr-only">Clear search</span>
                  </button>
                )}
              </div>
              {statusColumn && (
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by status">
                  {(['all', 'present', 'absent', 'unmarked'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStatusFilter(f)}
                      aria-pressed={statusFilter === f}
                      className={`tap-pad rounded-full px-3 py-1.5 text-xs font-bold capitalize transition-colors lg:px-2.5 lg:py-1 lg:text-[11px] ${
                        statusFilter === f
                          ? 'bg-ink text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <SheetGrid
            sheet={sheet}
            statusColumn={statusColumn}
            nameColumn={attendanceCols?.name}
            staged={stagedHere}
            highlight={highlight}
            visibleIndices={visibleIndices}
            newestFirst={newestFirst}
            onUpdateCell={onUpdateCell}
            onToggleAttendance={toggleAttendanceStatus}
            onDeleteRow={requestDeleteRow}
            onAddColumn={onAddColumn}
            onRenameColumn={onRenameColumn}
            onRemoveColumn={requestRemoveColumn}
            onValidationError={onValidationError}
          />
        </div>
      ) : active === REPORTS_TAB ? (
        <div role="tabpanel" aria-label={REPORTS_TAB} className="min-h-0 flex-1 overflow-y-auto bg-canvas">
          <ReportsPanel store={store} />
        </div>
      ) : (
        <div role="tabpanel" aria-label={SMS_TAB} className="min-h-0 flex-1 overflow-y-auto bg-canvas">
          <SmsExportsPanel store={store} onRequestReset={onRequestReset} />
        </div>
      )}
      <ConfirmDialog
        open={bulkPresent !== null}
        title="Change absent students to Present?"
        body={bulkPresent ?? ''}
        confirmLabel="Mark all Present"
        tone="danger"
        onCancel={() => setBulkPresent(null)}
        onConfirm={() => {
          setBulkPresent(null);
          store.markAllPresent();
        }}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title={pendingDelete?.title ?? ''}
        body={pendingDelete?.body ?? ''}
        confirmLabel={pendingDelete?.confirmLabel ?? 'Delete'}
        tone="danger"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          pendingDelete?.run();
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
