import { hydrateDay, recordDay } from '../lib/dayAttendance';
import { writeBatch, type StorageChange } from '../lib/persist';
import { rosterOf, trackLeft } from '../lib/studentHistory';
import { ensureStudentIds } from '../lib/students';
import type { StoredHistory, Workbook } from '../types';
import { attHistoryKey, classWorkbookKey, isWorkbook, parseAttendanceHistory, rememberClassRevision } from './storage';

export interface RegisterSnapshot {
  workbook: Workbook;
  history: StoredHistory;
  workbookRaw: string;
  historyRaw: string | null;
}

export function readRegisterSnapshot(label: string, date: string): RegisterSnapshot | null {
  try {
    const store = window.localStorage;
    const workbookRaw = store.getItem(classWorkbookKey(label));
    const historyRaw = store.getItem(attHistoryKey(label));
    const parsed: unknown = workbookRaw === null ? null : JSON.parse(workbookRaw);
    if (workbookRaw === null || !isWorkbook(parsed) || parsed.classLabel !== label) return null;
    const history = parseAttendanceHistory(historyRaw === null ? null : JSON.parse(historyRaw));
    return { workbook: hydrateDay(parsed, history, date), history, workbookRaw, historyRaw };
  } catch {
    return null;
  }
}

/** Compact fingerprint for a dated register. Ignore local revisions so a successful undo
 * can expose the preceding undo, even though the write incremented the revision. */
export function registerStamp(wb: Workbook): string {
  const text = JSON.stringify({ ...wb, rev: 0 });
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  }
  return hash.toString(16);
}

export function saveRegisterBatch(
  registers: { before: RegisterSnapshot; after: Workbook }[],
  date: string,
  relatedChanges: (registers: { workbook: Workbook; history: StoredHistory }[]) => StorageChange[],
) {
  const after = registers.map(({ before, after }) => {
    const tracked = trackLeft(ensureStudentIds(after), rosterOf(before.workbook), (key) =>
      Object.values(before.history).some((day) => !!day[key]),
    );
    const history = recordDay(before.history, tracked, date);
    const workbook = { ...tracked, rev: (before.workbook.rev ?? 0) + 1 };
    return { workbook: hydrateDay(workbook, history, date), history };
  });
  const changes = registers.flatMap(({ before }, i): StorageChange[] => {
    const label = before.workbook.classLabel;
    const { workbook, history } = after[i];
    const sameHistory = JSON.stringify(before.history) === JSON.stringify(history);
    const sameWorkbook = JSON.stringify({ ...before.workbook, rev: 0 }) === JSON.stringify({ ...workbook, rev: 0 });
    if (sameWorkbook) workbook.rev = before.workbook.rev;
    return [
      { key: classWorkbookKey(label), before: before.workbookRaw, after: sameWorkbook ? before.workbookRaw : JSON.stringify(workbook) },
      { key: attHistoryKey(label), before: before.historyRaw, after: sameHistory ? before.historyRaw : JSON.stringify(history) },
    ];
  });
  const result = writeBatch([...changes, ...relatedChanges(after)]);
  if (result.kind === 'saved') {
    for (const entry of after) rememberClassRevision(entry.workbook);
  }
  return { result, registers: after };
}
