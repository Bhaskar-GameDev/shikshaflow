import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app';
import { createMemoryStore } from '../../server/store/memory';
import type { Store } from '../../server/types';
import { MemoryStorage, installMemoryStorage } from '../test/memoryStorage';
import type { Workbook } from '../types';
import { mergeHistory } from './serverSync';
import { asStored, historyByName } from './studentHistory';

/**
 * The real sync engine against the real school server, in one process. Each "phone" has its own
 * localStorage, sessionStorage and its own copy of the app modules; the global `window` is switched
 * to a phone before it acts.
 */

const SECRET = 'sync-test-secret-'.padEnd(40, 'z');

/** Every student has a permanent ID (the app gives one before a register is first saved). */
const ID: Record<string, string> = { Asha: 'S-ASHA', Ravi: 'S-RAVI', Meena: 'S-MEENA' };
type Mark = 'Present' | 'Absent' | '';
/** A day's marks as stored: by student ID. */
const day = (marks: Record<string, Mark>): Record<string, Mark> => Object.fromEntries(Object.entries(marks).map(([n, st]) => [ID[n], st]));

const register = (label: string, status: Record<string, string> = {}, names: Record<string, string> = {}): Workbook => ({
  fileName: `${label}.xlsx`,
  classLabel: label,
  isDemo: false,
  sheets: [
    {
      name: 'Attendance',
      columns: ['Roll_No', 'Student_Name', 'Status', 'Student_ID'],
      rows: ['Asha', 'Ravi', 'Meena'].map((n, i) => ({ Roll_No: i + 1, Student_Name: names[n] ?? n, Status: status[n] ?? '', Student_ID: ID[n] })),
    },
  ],
});

/** A register as an older version of the app saved it: no student IDs. */
const oldRegister = (label: string): Workbook => ({
  fileName: `${label}.xlsx`,
  classLabel: label,
  isDemo: false,
  sheets: [{ name: 'Attendance', columns: ['Roll_No', 'Student_Name', 'Status'], rows: ['Asha', 'Ravi', 'Meena'].map((n, i) => ({ Roll_No: i + 1, Student_Name: n, Status: '' })) }],
});

interface Phone {
  name: string;
  win: unknown;
  storage: MemoryStorage;
  sync: typeof import('./serverSync');
  storageMod: typeof import('../store/storage');
  server: typeof import('./schoolServer');
  audit: typeof import('./audit');
}

let online = true;
/** Uploads fail (downloads still work): lets two phones download the same copy before either uploads. */
let uploadsFail = false;
let store: Store;

function serverFetch() {
  const app = createApp({ store, env: { SESSION_SECRET: SECRET, SHIKSHAFLOW_DEMO_SEED: '1' } });
  return (async (input: string | URL, init?: RequestInit) => {
    if (!online || (uploadsFail && init?.method === 'PUT')) throw new TypeError('Failed to fetch');
    return app(new Request(new URL(String(input), 'http://school.test'), init));
  }) as typeof fetch;
}

async function makePhone(name: string): Promise<Phone> {
  vi.resetModules();
  const storage = installMemoryStorage();
  const g = globalThis as unknown as { window: Record<string, unknown>; document?: unknown };
  const session = new MemoryStorage();
  g.window.sessionStorage = session;
  g.window.location = { protocol: 'https:' };
  const win = g.window;
  const [sync, storageMod, server, audit] = await Promise.all([import('./serverSync'), import('../store/storage'), import('./schoolServer'), import('./audit')]);
  server.setServerInfoForTests({ configured: true, reachable: true, needsSetup: false, setupAllowed: false, demo: true, ai: { gemini: false, groq: false, sarvam: false } });
  return { name, win, storage, sync, storageMod, server, audit };
}

function use(p: Phone): Phone {
  const g = globalThis as unknown as { window: unknown; localStorage: unknown };
  g.window = p.win;
  g.localStorage = (p.win as { localStorage: unknown }).localStorage;
  return p;
}

async function login(p: Phone, id: string, pin: string, role: 'teacher' | 'headteacher'): Promise<void> {
  use(p);
  const res = await p.server.api<{ token: string; expiresAt: number; user: { id: string; name: string; role: 'teacher' | 'headteacher'; classes: string[] } }>('auth/login', {
    method: 'POST',
    body: { id, pin },
    auth: false,
  });
  p.server.saveServerSession(res);
  p.sync.startSync(role);
  await settle(p);
}

/** Lets the pull started by startSync (and any flush) finish. */
async function settle(p: Phone): Promise<void> {
  use(p);
  for (let i = 0; i < 50 && (p.sync.getSyncState().busy || i < 3); i++) await new Promise((r) => setImmediate(r));
}

describe('mergeHistory', () => {
  it('adds entries only this phone has and keeps the school value where both differ', () => {
    const server = { '2026-12-01': { Asha: 'Present' as const, Ravi: 'Absent' as const } };
    const local = { '2026-12-01': { Asha: 'Absent' as const, Meena: 'Present' as const }, '2026-12-02': { Asha: 'Present' as const } };
    const r = mergeHistory(server, local);
    expect(r.merged).toEqual({ '2026-12-01': { Asha: 'Present', Ravi: 'Absent', Meena: 'Present' }, '2026-12-02': { Asha: 'Present' } });
    expect(r.added).toBe(2);
    expect(r.differing).toBe(1);
  });
});

describe('sync with the school server', () => {
  afterEach(() => {
    vi.useRealTimers();
    online = true;
    uploadsFail = false;
  });

  it('uploads, downloads, survives offline, resolves a two-phone conflict and uploads the log', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    store = createMemoryStore();
    (globalThis as { fetch: typeof fetch }).fetch = serverFetch();
    (globalThis as { document?: unknown }).document = { addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' };

    // Phone A: the headteacher creates Class 6A on the phone; it reaches the server.
    const A = await makePhone('A');
    await login(A, 'u-rao', '9999', 'headteacher');
    use(A);
    A.storageMod.saveClassWorkbook('6A', register('6A'), { force: true });
    A.storageMod.saveClassList([{ label: '6A', fileName: '6A.xlsx', createdAt: '2026-12-01' }]);
    expect(A.sync.getSyncState().pending).toEqual(['6A']);
    await A.sync.flush();
    expect((await store.getClass('6A'))?.rev).toBe(1);
    expect(A.sync.getSyncState().pending).toEqual([]);

    // Phone B: Lakshmi (teacher of 6A) logs in and gets the class from the server.
    const B = await makePhone('B');
    await login(B, 'u-lakshmi', '1111', 'teacher');
    use(B);
    expect(B.storageMod.loadClassList().map((c) => c.label)).toEqual(['6A']);
    expect(B.storageMod.loadClassWorkbook('6A')?.sheets[0].rows.map((r) => r.Student_Name)).toEqual(['Asha', 'Ravi', 'Meena']);

    // B takes the roll call with no connection: it waits on the phone, then uploads.
    online = false;
    B.storageMod.saveClassWorkbook('6A', register('6A', { Asha: 'Absent', Ravi: 'Present', Meena: 'Present' }));
    B.storageMod.saveAttendanceHistory('6A', asStored({ '2026-12-01': day({ Asha: 'Absent', Ravi: 'Present', Meena: 'Present' }) }));
    await B.sync.flush();
    expect(B.sync.getSyncState()).toMatchObject({ offline: true, pending: ['6A'] });
    expect((await store.getClass('6A'))?.rev).toBe(1);
    online = true;
    await B.sync.flush();
    expect(B.sync.getSyncState()).toMatchObject({ offline: false, pending: [] });
    const afterB = await store.getClass('6A');
    expect(afterB?.rev).toBe(2);
    expect(afterB?.history['2026-12-01']).toEqual(day({ Asha: 'Absent', Ravi: 'Present', Meena: 'Present' }));
    expect(afterB?.updatedBy).toBe("Lakshmi Ma'am");

    // A has not pulled, and records a different day on its old copy: the server refuses the stale
    // copy, A shows the school copy, adds its own day to it and uploads that.
    use(A);
    const notices: string[] = [];
    A.sync.onSyncNotice((t) => notices.push(t));
    A.storageMod.saveAttendanceHistory('6A', asStored({ '2026-12-02': day({ Asha: 'Present', Ravi: 'Present', Meena: 'Absent' }) }));
    await A.sync.flush();
    await A.sync.flush();
    const merged = await store.getClass('6A');
    expect(merged?.history).toEqual({
      '2026-12-01': day({ Asha: 'Absent', Ravi: 'Present', Meena: 'Present' }),
      '2026-12-02': day({ Asha: 'Present', Ravi: 'Present', Meena: 'Absent' }),
    });
    expect(merged?.rev).toBe(3);
    expect(notices.join(' ')).toContain('also changed on another phone');
    expect(A.storageMod.loadAttendanceHistory('6A')['2026-12-01']).toEqual(day({ Asha: 'Absent', Ravi: 'Present', Meena: 'Present' }));
    expect(A.storage.getItem(A.sync.conflictCopyKey('6A'))).not.toBeNull();

    // B pulls and sees A's day.
    use(B);
    await B.sync.pull('teacher');
    expect(B.storageMod.loadAttendanceHistory('6A')['2026-12-02']).toEqual(day({ Asha: 'Present', Ravi: 'Present', Meena: 'Absent' }));

    // A reading check taken on B reaches the server with the class, and A gets it. A's own check,
    // taken before A had pulled, is kept and uploaded too: neither phone loses one.
    const check = (id: string, student: string, at: string) => ({ id, student, passageId: 'l1-mango', level: 1, at, statuses: [], wordsCorrect: 20, accuracy: 0.9, wpm: 40 });
    use(B);
    B.storageMod.saveReadingChecks('6A', [check('rc-b', 'Asha', '2026-12-02T09:00:00.000Z')]);
    await B.sync.flush();
    expect(((await store.getClass('6A'))?.workbook as { reading?: { id: string }[] }).reading?.map((c) => c.id)).toEqual(['rc-b']);
    use(A);
    A.storageMod.saveReadingChecks('6A', [check('rc-a', 'Ravi', '2026-12-03T09:00:00.000Z')]);
    await A.sync.flush();
    await A.sync.flush();
    expect(A.storageMod.loadReadingChecks('6A').map((c) => c.id)).toEqual(['rc-b', 'rc-a']);
    expect(((await store.getClass('6A'))?.workbook as { reading?: { id: string }[] }).reading?.map((c) => c.id)).toEqual(['rc-b', 'rc-a']);
    // The register saved on the phone never carries the reading list inside it.
    expect((A.storageMod.loadClassWorkbook('6A') as unknown as { reading?: unknown }).reading).toBeUndefined();
    use(B);
    await B.sync.pull('teacher');
    expect(B.storageMod.loadReadingChecks('6A').map((c) => c.id)).toEqual(['rc-b', 'rc-a']);

    // B's activity log reaches the server, stamped with the logged-in teacher.
    B.audit.logEvent('attendance_tap', 'Asha marked Absent', { classLabel: '6A', actor: { name: 'Someone Else', role: 'Teacher' } });
    await B.sync.flush();
    const rows = await store.allAudit();
    const tap = rows.find((r) => r.action === 'attendance_tap');
    expect(tap).toMatchObject({ actor: "Lakshmi Ma'am", claimedActor: 'Someone Else', source: 'device' });

    // A teacher cannot put a new class on the server: it stays on the phone, flagged.
    use(B);
    B.storageMod.saveClassWorkbook('9Z', register('9Z'), { force: true });
    await B.sync.flush();
    expect(Object.keys(B.sync.getSyncState().blocked)).toEqual(['9Z']);
    expect(await store.getClass('9Z')).toBeNull();

    // The headteacher deletes 6A on phone A: it is deleted on the server and disappears from B.
    use(A);
    A.storageMod.deleteClassWorkbook('6A');
    A.sync.classDeleted('6A');
    await A.sync.flush();
    expect(await store.getClass('6A')).toBeNull();
    use(B);
    await B.sync.pull('teacher');
    expect(B.storageMod.loadClassList().map((c) => c.label)).toEqual([]);

    A.sync.stopSync();
    B.sync.stopSync();
  });

  const start = (): void => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    store = createMemoryStore();
    (globalThis as { fetch: typeof fetch }).fetch = serverFetch();
    (globalThis as { document?: unknown }).document = { addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' };
  };

  it('a student renamed on one phone keeps a day another phone recorded before it saw the rename', async () => {
    start();
    const A = await makePhone('A');
    await login(A, 'u-rao', '9999', 'headteacher');
    use(A);
    A.storageMod.saveClassWorkbook('6A', register('6A'), { force: true });
    A.storageMod.saveClassList([{ label: '6A', fileName: '6A.xlsx', createdAt: '2026-12-01' }]);
    await A.sync.flush();
    const B = await makePhone('B');
    await login(B, 'u-lakshmi', '1111', 'teacher');

    // A renames Ravi. B, with no connection and still showing "Ravi", marks him absent.
    use(A);
    A.storageMod.saveClassWorkbook('6A', register('6A', {}, { Ravi: 'Ravi Kumar' }));
    await A.sync.flush();
    use(B);
    online = false;
    B.storageMod.saveAttendanceHistory('6A', asStored({ '2026-12-02': day({ Asha: 'Present', Ravi: 'Absent', Meena: 'Present' }) }));
    await B.sync.flush();
    online = true;
    await B.sync.flush();
    await B.sync.flush();

    // The school copy and B both show the day under the student's new name.
    const school = await store.getClass('6A');
    expect(school?.history['2026-12-02']).toEqual(day({ Asha: 'Present', Ravi: 'Absent', Meena: 'Present' }));
    use(B);
    const wb = B.storageMod.loadClassWorkbook('6A')!;
    expect(historyByName(B.storageMod.loadAttendanceHistory('6A'), wb)['2026-12-02']).toEqual({ Asha: 'Present', 'Ravi Kumar': 'Absent', Meena: 'Present' });
    A.sync.stopSync();
    B.sync.stopSync();
  });

  it('a class last saved by an older version is put on student IDs, and two phones end up with the same ones', async () => {
    start();
    await store.putClass('6A', { workbook: oldRegister('6A'), history: { '2026-12-01': { Asha: 'Absent', Ravi: 'Present', Gita: 'Absent' } }, fileName: '6A.xlsx' }, 0, 'Rao Sir');

    // Both phones download the old copy before either can upload, so each gives the students IDs of its own.
    uploadsFail = true;
    const A = await makePhone('A');
    await login(A, 'u-rao', '9999', 'headteacher');
    const B = await makePhone('B');
    await login(B, 'u-lakshmi', '1111', 'teacher');
    uploadsFail = false;
    const idsOn = (p: Phone): Record<string, string> => {
      use(p);
      const rows = p.storageMod.loadClassWorkbook('6A')!.sheets[0].rows;
      return Object.fromEntries(rows.map((r) => [String(r.Student_Name), String(r.Student_ID)]));
    };
    const a = idsOn(A);
    const b = idsOn(B);
    expect(Object.values(a).every((id) => id.length > 4)).toBe(true);
    expect(a.Asha).not.toBe(b.Asha);
    // The old day is readable on B at once, by name.
    use(B);
    expect(historyByName(B.storageMod.loadAttendanceHistory('6A'), B.storageMod.loadClassWorkbook('6A')!)['2026-12-01']).toEqual({ Asha: 'Absent', Ravi: 'Present' });

    // B records a new day under its own IDs; A's converted copy reaches the school first.
    B.storageMod.saveAttendanceHistory('6A', asStored({ ...B.storageMod.loadAttendanceHistory('6A'), '2026-12-02': { [b.Asha]: 'Present', [b.Ravi]: 'Absent', [b.Meena]: 'Present' } }));
    use(A);
    await A.sync.flush();
    use(B);
    await B.sync.flush();
    await B.sync.flush();

    const school = await store.getClass('6A');
    const schoolWb = school!.workbook as Workbook;
    expect(Object.fromEntries(schoolWb.sheets[0].rows.map((r) => [String(r.Student_Name), String(r.Student_ID)]))).toEqual(a);
    expect(school?.history['2026-12-02']).toEqual({ [a.Asha]: 'Present', [a.Ravi]: 'Absent', [a.Meena]: 'Present' });
    expect(idsOn(B)).toEqual(a);
    // Gita had a day in the old copy but is not in the register: kept as a former student, by name.
    expect(Object.values(schoolWb.left ?? {})).toEqual([{ name: 'Gita' }]);
    expect(historyByName(asStored(school!.history), schoolWb)['2026-12-01']).toEqual({ Asha: 'Absent', Ravi: 'Present' });
    A.sync.stopSync();
    B.sync.stopSync();
  });
});
