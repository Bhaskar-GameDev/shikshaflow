import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryStorage, type MemoryStorage } from '../test/memoryStorage';

let storage: MemoryStorage;

async function fresh() {
  vi.resetModules();
  storage = installMemoryStorage();
  const migrations = await import('./migrations');
  const store = await import('./storage');
  const persist = await import('../lib/persist');
  return { ...migrations, ...store, ...persist };
}

const legacyWorkbook = {
  fileName: 'Class_7C.xlsx',
  classLabel: '7C',
  isDemo: false,
  sheets: [{ name: 'Attendance', columns: ['Student_Name', 'Status'], rows: [{ Student_Name: 'Asha', Status: 'Present' }] }],
};

describe('storage migrations (SF-10, SF-16)', () => {
  beforeEach(() => vi.resetModules());

  it('a brand-new device is a first launch and starts at the current version', async () => {
    const m = await fresh();
    const r = m.runMigrations();
    expect(r.firstLaunch).toBe(true);
    expect(m.isFirstLaunch()).toBe(true);
    expect(JSON.parse(storage.getItem(m.SCHEMA_VERSION_KEY)!)).toBe(m.currentSchemaVersion());
  });

  it('keeps an interrupted first launch eligible to seed on reload', async () => {
    const m = await fresh();
    m.runMigrations();
    m.runMigrations();
    expect(m.readJson(m.KEYS.demoPending)).toBe(true);
    m.clearAll();
    expect(m.readJson(m.KEYS.demoPending)).toBeNull();
  });

  it('existing data without a version is migrated, not treated as a new device', async () => {
    const m = await fresh();
    storage.setItem('shikshaflow.workbook.v1', JSON.stringify(legacyWorkbook));
    storage.setItem('shikshaflow.dayRepair.7C.v1', '1');
    const r = m.runMigrations();
    expect(r.firstLaunch).toBe(false);
    expect(r.from).toBe(0);
    expect(m.loadClassList().map((c) => c.label)).toEqual(['7C']);
    expect(m.loadClassWorkbook('7C')?.sheets[0].rows[0].Student_Name).toBe('Asha');
    // The duplicate mirror and the old repair flags are gone.
    expect(storage.getItem('shikshaflow.workbook.v1')).toBeNull();
    expect(storage.getItem('shikshaflow.dayRepair.7C.v1')).toBeNull();
  });

  it('dated attendance moves from student names onto Student_IDs (step 3)', async () => {
    const m = await fresh();
    const wb = {
      fileName: 'Class_7C.xlsx',
      classLabel: '7C',
      isDemo: false,
      sheets: [{ name: 'Attendance', columns: ['Student_Name', 'Status', 'Student_ID'], rows: [{ Student_Name: 'Asha', Status: '', Student_ID: 'SA' }, { Student_Name: 'Ravi', Status: '', Student_ID: 'SR' }] }],
    };
    storage.setItem(m.classWorkbookKey('7C'), JSON.stringify(wb));
    storage.setItem(m.KEYS.classList, JSON.stringify([{ label: '7C', fileName: wb.fileName, createdAt: '2026-12-01' }]));
    // As version 2 stored it: by name. Meena has since left the class.
    storage.setItem(m.attHistoryKey('7C'), JSON.stringify({ '2026-12-01': { Asha: 'Absent', Ravi: 'Present', Meena: 'Absent' } }));
    storage.setItem(m.SCHEMA_VERSION_KEY, '2');
    const r = m.runMigrations();
    expect(r.applied).toEqual(['Store dated attendance by Student_ID']);
    const day = m.loadAttendanceHistory('7C')['2026-12-01'];
    expect(day.SA).toBe('Absent');
    expect(day.SR).toBe('Present');
    const left = m.loadClassWorkbook('7C')!.left!;
    const [meenaId] = Object.keys(left);
    expect(left[meenaId]).toEqual({ name: 'Meena' });
    expect(day[meenaId]).toBe('Absent');
    expect(Object.keys(day).sort()).toEqual(['SA', 'SR', meenaId].sort());
  });

  it('runs each step once: a second launch applies nothing', async () => {
    const m = await fresh();
    storage.setItem('shikshaflow.classList.v1', '[]');
    m.runMigrations();
    expect(m.runMigrations().applied).toEqual([]);
  });

  it('after "Clear register" the device is not new: the version survives and no demo is seeded', async () => {
    const m = await fresh();
    m.runMigrations();
    m.saveClassList([{ label: '6A', fileName: 'x', createdAt: '' }]);
    m.clearAll();
    expect(storage.getItem(m.SCHEMA_VERSION_KEY)).not.toBeNull();
    vi.resetModules();
    const again = await import('./migrations');
    expect(again.runMigrations().firstLaunch).toBe(false);
  });

  it('a write that does not fit is reported, not swallowed', async () => {
    const m = await fresh();
    const failures: string[] = [];
    m.onWriteFailure((f) => failures.push(`${f.key}:${f.reason}`));
    storage.quota = 50;
    expect(m.save('shikshaflow.big', 'x'.repeat(100))).toBe(false);
    expect(failures).toEqual(['shikshaflow.big:full']);
  });
});
