import { describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from '../test/memoryStorage';
import type { Workbook } from '../types';
import { asStored } from '../lib/studentHistory';

const wb = (status: string): Workbook => ({
  fileName: 'x.xlsx',
  classLabel: '6A',
  isDemo: false,
  sheets: [{ name: 'Attendance', columns: ['Student_Name', 'Status'], rows: [{ Student_Name: 'Asha', Status: status }] }],
});

/** Two "tabs" = two separately imported copies of the storage module sharing one localStorage. */
async function twoTabs() {
  vi.resetModules();
  installMemoryStorage();
  const a = await import('./storage');
  vi.resetModules();
  const b = await import('./storage');
  return { a, b };
}

describe('class register revisions (SF-09)', () => {
  it('a stale tab cannot overwrite a newer save', async () => {
    const { a, b } = await twoTabs();
    expect(a.saveClassWorkbook('6A', wb(''), { force: true })).toBe('saved');
    a.loadClassWorkbook('6A');
    b.loadClassWorkbook('6A');
    expect(a.saveClassWorkbook('6A', wb('Absent'))).toBe('saved');
    // Tab B still holds the old revision.
    expect(b.classChangedElsewhere('6A')).toBe(true);
    expect(b.saveClassWorkbook('6A', wb('Present'))).toBe('conflict');
    expect(b.loadClassWorkbook('6A')?.sheets[0].rows[0].Status).toBe('Absent');
    // After re-reading, tab B may save.
    expect(b.saveClassWorkbook('6A', wb('Present'))).toBe('saved');
  });

  it('saving exactly what is stored writes nothing', async () => {
    const { a } = await twoTabs();
    a.saveClassWorkbook('6A', wb('Absent'), { force: true });
    const rev = a.storedClassRev('6A');
    expect(a.saveClassWorkbook('6A', wb('Absent'))).toBe('unchanged');
    expect(a.storedClassRev('6A')).toBe(rev);
  });

  it('a deliberate replacement (upload, demo) overrides with force', async () => {
    const { a, b } = await twoTabs();
    a.saveClassWorkbook('6A', wb(''), { force: true });
    b.loadClassWorkbook('6A');
    a.loadClassWorkbook('6A');
    a.saveClassWorkbook('6A', wb('Absent'));
    expect(b.saveClassWorkbook('6A', wb('Present'), { force: true })).toBe('saved');
  });
});

describe('confirmed register batches', () => {
  const date = '2026-12-13';

  async function batchFixture() {
    const memory = installMemoryStorage();
    vi.resetModules();
    const storage = await import('./storage');
    const batch = await import('./registerBatch');
    const persistence = await import('../lib/persist');
    storage.saveClassWorkbook('6A', wb(''), { force: true });
    storage.saveClassWorkbook('3B', { ...wb(''), classLabel: '3B' }, { force: true });
    storage.saveAttendanceHistory('6A', asStored({ '2026-12-12': { Asha: 'Absent' } }));
    const updates = ['6A', '3B'].map((label) => ({
      before: batch.readRegisterSnapshot(label, date)!,
      after: { ...wb('Present'), classLabel: label },
    }));
    return { memory, storage, batch, persistence, updates };
  }

  it('rejects a changed second register before writing either class', async () => {
    const { storage, batch, updates } = await batchFixture();
    storage.saveClassWorkbook('3B', { ...wb('Absent'), classLabel: '3B' }, { force: true });
    const { result } = batch.saveRegisterBatch(updates, date, () => []);
    expect(result).toEqual({ kind: 'conflict', key: storage.classWorkbookKey('3B') });
    expect(storage.loadClassWorkbook('6A')?.sheets[0].rows[0].Status).toBe('');
    expect(storage.loadClassWorkbook('3B')?.sheets[0].rows[0].Status).toBe('Absent');
    expect(storage.loadAttendanceHistory('6A')[date]).toBeUndefined();
  });

  it('rolls back an interrupted write before announcing success and accepts a retry', async () => {
    const { memory, storage, batch, persistence, updates } = await batchFixture();
    const notify = vi.fn();
    const unsubscribe = persistence.onWriteSuccess(notify);
    const originalWrite = memory.setItem.bind(memory);
    const undoKey = storage.KEYS.undo;
    const write = vi.spyOn(memory, 'setItem').mockImplementation((key, value) => {
      if (key === undoKey) throw new DOMException('Full', 'QuotaExceededError');
      originalWrite(key, value);
    });
    const related = () => [{ key: undoKey, before: null, after: '[]' }];
    expect(batch.saveRegisterBatch(updates, date, related).result).toEqual({ kind: 'failed', key: undoKey });
    expect(notify).not.toHaveBeenCalled();
    for (const { before } of updates) {
      const label = before.workbook.classLabel;
      expect(memory.getItem(storage.classWorkbookKey(label))).toBe(before.workbookRaw);
      expect(memory.getItem(storage.attHistoryKey(label))).toBe(before.historyRaw);
    }
    write.mockRestore();
    const { registers, result } = batch.saveRegisterBatch(updates, date, related);
    expect(result.kind).toBe('saved');
    expect(notify).toHaveBeenCalledWith(undoKey);
    expect(storage.loadAttendanceHistory('6A')['2026-12-12']).toEqual({ Asha: 'Absent' });
    for (const { workbook, history } of registers) {
      const snapshot = batch.readRegisterSnapshot(workbook.classLabel, date)!;
      expect(Object.values(history[date])).toEqual(['Present']);
      expect(batch.registerStamp(snapshot.workbook)).toBe(batch.registerStamp(workbook));
      expect(storage.classChangedElsewhere(workbook.classLabel)).toBe(false);
    }
    unsubscribe();
  });
});
