import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, MessageSquareText, Plus, Table2, Trash2 } from 'lucide-react';
import { ROLE_LABEL, inspectWorkbook, type Mutation } from '../agent';
import { sanitizePhoneInput, validateCellEdit } from '../lib/validation';
import type { ShikshaStore } from '../store/useShikshaStore';
import { SMS_TAB, cellKey, type CellValue, type SheetData } from '../types';
import { SmsExportsPanel } from './SmsExportsPanel';

function ValueView({ value }: { value: CellValue }) {
  if (value === null || value === '') return <span className="text-slate-300">—</span>;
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
  staged: Mutation[];
  highlight: ShikshaStore['highlight'];
  onUpdateCell: (rowIndex: number, column: string, value: string) => void;
  onDeleteRow: (rowIndex: number) => void;
  onValidationError: (msg: string) => void;
}

function SheetGrid({ sheet, staged, highlight, onUpdateCell, onDeleteRow, onValidationError }: GridProps) {
  const firstChange = useRef<HTMLTableCellElement | null>(null);
  const [editing, setEditing] = useState<{ row: number; col: string; val: string } | null>(null);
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
      <td className="sticky left-0 z-[1] border-b border-r border-slate-200 bg-slate-100 px-2 py-2 text-center text-xs font-semibold text-slate-500">
        {isGhost ? (
          '+'
        ) : (
          <div className="flex items-center justify-center gap-1">
            <span>{rowIndex + 1}</span>
            <button
              type="button"
              onClick={() => onDeleteRow(rowIndex)}
              className="hidden h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-danger-soft hover:text-danger group-hover:inline-flex"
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
                  if (e.key === 'Escape') setEditing(null);
                }}
                onClick={(e) => e.stopPropagation()}
                className="w-full min-w-[5rem] rounded border-2 border-ink bg-white px-2 py-0.5 text-sm font-medium focus:outline-none"
              />
            ) : pending ? (
              <span className="inline-flex items-center gap-1.5">
                {!isGhost && value !== null && value !== '' && (
                  <span className="text-slate-400 line-through">{String(value)}</span>
                )}
                <span className="font-bold text-amber-800">
                  <ValueView value={pending.newValue} />
                </span>
              </span>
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
            <th scope="col" className="sticky left-0 top-0 z-[3] w-10 border-b border-r border-slate-300 bg-slate-200 px-2 py-2 text-xs text-slate-500">
              #
            </th>
            {sheet.columns.map((c) => (
              <th
                key={c}
                scope="col"
                className="sticky top-0 z-[2] whitespace-nowrap border-b border-slate-300 bg-slate-200 px-3 py-2 text-left text-xs font-bold uppercase tracking-wide text-slate-700"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((_, i) => renderRow(i, false))}
          {ghostRows.map((i) => renderRow(i, true))}
        </tbody>
      </table>
      {sheet.rows.length === 0 && ghostRows.length === 0 && (
        <p className="p-6 text-center text-sm text-slate-500">This tab has headers but no rows yet.</p>
      )}
    </div>
  );
}

/** Right column: the live multi-tab workbook, with staged edits previewed in place and commits pulsed in emerald. */
export function SheetViewer({ store, onRequestReset }: { store: ShikshaStore; onRequestReset: () => void }) {
  const { workbook, plan, highlight, smsQueue } = store;
  const schema = useMemo(() => inspectWorkbook(workbook), [workbook]);
  const tabNames = [...workbook.sheets.map((s) => s.name), SMS_TAB];
  const active = tabNames.includes(store.activeTab) ? store.activeTab : tabNames[0];
  const sheet = workbook.sheets.find((s) => s.name === active);
  const stagedHere = useMemo(() => (plan ? plan.mutations.filter((m) => m.sheet === active) : []), [plan, active]);
  const role = schema.sheets.find((s) => s.name === active)?.role ?? 'unknown';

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
          const queued = name === SMS_TAB ? smsQueue.filter((m) => m.status === 'Queued').length : 0;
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
              {name === SMS_TAB ? <MessageSquareText size={16} aria-hidden /> : <Table2 size={16} aria-hidden />}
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
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
            <p className="min-w-0 text-xs text-slate-600">
              <span className="font-bold text-slate-800">{ROLE_LABEL[role]}</span> · {sheet.rows.length} rows ·{' '}
              {sheet.columns.length} columns
              {stagedHere.length > 0 && (
                <span className="ml-2 inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800 outline-dashed outline-1 outline-amber-400">
                  <Eye size={12} aria-hidden />
                  {stagedHere.length} staged cell{stagedHere.length === 1 ? '' : 's'} previewed - not saved yet
                </span>
              )}
            </p>
            <div className="flex items-center gap-1">
              <button type="button" className="btn-ghost" onClick={() => store.addSheetRow(sheet.name)}>
                <Plus size={16} aria-hidden />
                Add row
              </button>
              <button type="button" className="btn-ghost" onClick={() => store.exportCsv(sheet.name)}>
                <Download size={16} aria-hidden />
                Export .csv
              </button>
            </div>
          </div>
          <SheetGrid
            sheet={sheet}
            staged={stagedHere}
            highlight={highlight}
            onUpdateCell={(row, col, val) => store.updateCell(sheet.name, row, col, val)}
            onDeleteRow={(row) => store.deleteSheetRow(sheet.name, row)}
            onValidationError={(msg) => store.showToast(msg, 'warn')}
          />
        </div>
      ) : (
        <div role="tabpanel" aria-label={SMS_TAB} className="min-h-0 flex-1 overflow-y-auto bg-canvas">
          <SmsExportsPanel store={store} onRequestReset={onRequestReset} />
        </div>
      )}
    </div>
  );
}
