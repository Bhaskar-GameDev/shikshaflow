import {
  cellKey,
  type CellChange,
  type RemovedRow,
  type Row,
  type SheetData,
  type UndoRecord,
  type Workbook,
} from '../types';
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

/** Applies column / tab changes in place on already-cloned sheets. */
function applyStructural(sheets: SheetData[], plan: Plan): void {
  for (const c of plan.structural ?? []) {
    if (c.op === 'addSheet') {
      if (!sheets.some((s) => s.name === c.sheet)) sheets.push({ name: c.sheet, columns: [...c.columns], rows: [] });
      continue;
    }
    const sheet = sheets.find((s) => s.name === c.sheet);
    if (!sheet) continue;
    if (c.op === 'addColumn' && !sheet.columns.includes(c.column)) {
      sheet.columns = [...sheet.columns, c.column];
      for (const r of sheet.rows) r[c.column] = null;
    } else if (c.op === 'removeColumn' && sheet.columns.includes(c.column)) {
      sheet.columns = sheet.columns.filter((col) => col !== c.column);
      for (const r of sheet.rows) delete r[c.column];
    } else if (c.op === 'renameColumn' && sheet.columns.includes(c.column) && !sheet.columns.includes(c.newName)) {
      sheet.columns = sheet.columns.map((col) => (col === c.column ? c.newName : col));
      for (const r of sheet.rows) {
        r[c.newName] = r[c.column] ?? null;
        delete r[c.column];
      }
    }
  }
}

export function applyPlan(workbook: Workbook, plan: Plan, commitId: string, now: Date): CommitResult {
  const affected = new Set(plan.mutations.map((m) => m.sheet));
  for (const c of plan.structural ?? []) affected.add(c.sheet);
  // Exact copies of every tab a column / tab change touches, so undo can put them back.
  const snapshots = [...new Set((plan.structural ?? []).map((c) => c.sheet))].map((name) => {
    const s = workbook.sheets.find((x) => x.name === name);
    return { name, sheet: s ? { ...s, columns: [...s.columns], rows: s.rows.map((r) => ({ ...r })) } : null };
  });
  if (plan.studentRemovals) {
    for (const rem of plan.studentRemovals) {
      if (rem.attendanceSheet) affected.add(rem.attendanceSheet);
      if (rem.marksSheet) affected.add(rem.marksSheet);
    }
  }

  const sheets = cloneSheets(workbook, affected);
  applyStructural(sheets, plan);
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

  const removedRows: RemovedRow[] = [];
  if (plan.studentRemovals && plan.studentRemovals.length > 0) {
    const bySheet = new Map<string, number[]>();
    for (const rem of plan.studentRemovals) {
      const aSheet = rem.attendanceSheet ?? 'Attendance';
      bySheet.set(aSheet, [...(bySheet.get(aSheet) ?? []), rem.attendanceRowIndex]);
      if (rem.marksSheet && rem.marksRowIndex !== undefined && rem.marksRowIndex >= 0) {
        bySheet.set(rem.marksSheet, [...(bySheet.get(rem.marksSheet) ?? []), rem.marksRowIndex]);
      }
    }

    for (const [sheetName, indices] of bySheet.entries()) {
      const sheet = sheets.find((s) => s.name === sheetName);
      if (!sheet) continue;
      // Sort indices descending to avoid index shifting
      const sortedDesc = [...new Set(indices)].sort((a, b) => b - a);
      for (const idx of sortedDesc) {
        if (idx >= 0 && idx < sheet.rows.length) {
          removedRows.push({ sheet: sheetName, rowIndex: idx, row: { ...sheet.rows[idx] } });
          sheet.rows.splice(idx, 1);
        }
      }
    }
  }

  return {
    workbook: { ...workbook, sheets },
    undo: {
      id: commitId,
      at: toTimestamp(now),
      summary: plan.headline,
      cells,
      appended: [...appended.entries()].map(([sheet, count]) => ({ sheet, count })),
      removedRows: removedRows.length > 0 ? removedRows : undefined,
      sheetSnapshots: snapshots.length > 0 ? snapshots : undefined,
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
  const affected = new Set([
    ...record.cells.map((c) => c.sheet),
    ...record.appended.map((a) => a.sheet),
    ...(record.removedRows?.map((r) => r.sheet) ?? []),
  ]);
  const sheets = cloneSheets(workbook, affected);

  // Restore removed rows first in ascending index order so they return to their exact original indices
  if (record.removedRows && record.removedRows.length > 0) {
    const sortedAsc = [...record.removedRows].sort((a, b) => a.rowIndex - b.rowIndex);
    for (const rem of sortedAsc) {
      const sheet = sheets.find((s) => s.name === rem.sheet);
      if (sheet) {
        sheet.rows.splice(rem.rowIndex, 0, { ...rem.row });
      }
    }
  }

  for (const c of [...record.cells].reverse()) {
    const sheet = sheets.find((s) => s.name === c.sheet);
    if (!sheet || c.rowIndex >= sheet.rows.length) continue;
    sheet.rows[c.rowIndex][c.column] = c.oldValue;
  }
  for (const a of record.appended) {
    const sheet = sheets.find((s) => s.name === a.sheet);
    if (sheet) sheet.rows.splice(Math.max(0, sheet.rows.length - a.count), a.count);
  }
  // Column / tab changes: put each touched tab back exactly as it was (or remove a tab the commit added).
  let finalSheets = sheets;
  for (const snap of record.sheetSnapshots ?? []) {
    finalSheets = snap.sheet
      ? finalSheets.map((s) => (s.name === snap.name ? { ...snap.sheet!, columns: [...snap.sheet!.columns], rows: snap.sheet!.rows.map((r) => ({ ...r })) } : s))
      : finalSheets.filter((s) => s.name !== snap.name);
  }

  const changedKeys = record.cells
    .filter((c) => {
      const sheet = finalSheets.find((s) => s.name === c.sheet);
      return !!sheet && c.rowIndex < sheet.rows.length;
    })
    .map((c) => cellKey(c.sheet, c.rowIndex, c.column));

  return { workbook: { ...workbook, sheets: finalSheets }, changedKeys };
}
