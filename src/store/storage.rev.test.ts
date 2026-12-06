import { describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from '../test/memoryStorage';
import type { Workbook } from '../types';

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
