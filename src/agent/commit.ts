import { cellKey, type CellChange, type Row, type SheetData, type UndoRecord, type Workbook } from '../types';
import { toTimestamp } from '../lib/dates';
import type { Plan } from './types';

/**
 * The only two functions in the app that write to a workbook. Both return a new
 * workbook (the input is never mutated) and both are called only from an
 * explicit teacher action: Confirm, or Undo.
 */

function cloneSheets(workbook: Workbook, affected: Set<string>): SheetData[] {
  return workbook.sheets.map((s) =>
    affected.has(s.name) ? { ...s, rows: s.rows.map((r) => ({ ...r })) } : s,
  );
}

function blankRow(columns: string[]): Row {
  const row: Row = {};
  for (const c of columns) row[c] = null;
  return row;
}

export interface CommitResult {
  workbook: Workbook;
  undo: UndoRecord;
  changedKeys: string[];
}

export function applyPlan(workbook: Workbook, plan: Plan, commitId: string, now: Date): CommitResult {
  const affected = new Set(plan.mutations.map((m) => m.sheet));
  const sheets = cloneSheets(workbook, affected);
  const cells: CellChange[] = [];
  const appended = new Map<string, number>();
  const changedKeys: string[] = [];

  for (const m of plan.mutations) {
    const sheet = sheets.find((s) => s.name === m.sheet);
    if (!sheet || !sheet.columns.includes(m.column)) continue;
    while (sheet.rows.length <= m.rowIndex) {
      sheet.rows.push(blankRow(sheet.columns));
      appended.set(sheet.name, (appended.get(sheet.name) ?? 0) + 1);
    }
    sheet.rows[m.rowIndex][m.column] = m.newValue;
    cells.push({ sheet: m.sheet, rowIndex: m.rowIndex, column: m.column, oldValue: m.oldValue, newValue: m.newValue });
    changedKeys.push(cellKey(m.sheet, m.rowIndex, m.column));
  }

  return {
    workbook: { ...workbook, sheets },
    undo: {
      id: commitId,
      at: toTimestamp(now),
      summary: plan.headline,
      cells,
      appended: [...appended.entries()].map(([sheet, count]) => ({ sheet, count })),
      smsIds: [],
    },
    changedKeys,
  };
}

export interface UndoResult {
  workbook: Workbook;
  changedKeys: string[];
}

/** Reverts exactly one commit: restores every old value and removes the rows that commit appended. */
export function applyUndo(workbook: Workbook, record: UndoRecord): UndoResult {
  const affected = new Set([...record.cells.map((c) => c.sheet), ...record.appended.map((a) => a.sheet)]);
  const sheets = cloneSheets(workbook, affected);

  for (const c of [...record.cells].reverse()) {
    const sheet = sheets.find((s) => s.name === c.sheet);
    if (!sheet || c.rowIndex >= sheet.rows.length) continue;
    sheet.rows[c.rowIndex][c.column] = c.oldValue;
  }
  for (const a of record.appended) {
    const sheet = sheets.find((s) => s.name === a.sheet);
    if (sheet) sheet.rows.splice(Math.max(0, sheet.rows.length - a.count), a.count);
  }

  const changedKeys = record.cells
    .filter((c) => {
      const sheet = sheets.find((s) => s.name === c.sheet);
      return !!sheet && c.rowIndex < sheet.rows.length;
    })
    .map((c) => cellKey(c.sheet, c.rowIndex, c.column));

  return { workbook: { ...workbook, sheets }, changedKeys };
}
