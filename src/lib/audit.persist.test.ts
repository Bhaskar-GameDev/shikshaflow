import { describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from '../test/memoryStorage';

describe('activity log persistence (SF-09, SF-16)', () => {
  it('merges with events another tab wrote instead of overwriting them', async () => {
    vi.resetModules();
    const storage = installMemoryStorage();
    const audit = await import('./audit');
    audit.logEvent('login', 'Tab A event');
    // Another tab appends its own event directly to storage.
    const stored = JSON.parse(storage.getItem(audit.AUDIT_KEY)!);
    storage.setItem(audit.AUDIT_KEY, JSON.stringify([{ ...stored[0], id: 'a_zzzz_other', summary: 'Tab B event' }, ...stored]));
    audit.logEvent('logout', 'Tab A second event');
    const final = JSON.parse(storage.getItem(audit.AUDIT_KEY)!).map((e: { summary: string }) => e.summary);
    expect(final).toEqual(expect.arrayContaining(['Tab A event', 'Tab B event', 'Tab A second event']));
  });

  it('a full phone keeps every event in memory and reports the failure (no silent halving)', async () => {
    vi.resetModules();
    const storage = installMemoryStorage();
    const persist = await import('./persist');
    const audit = await import('./audit');
    for (let i = 0; i < 20; i++) audit.logEvent('login', `event ${i}`);
    const failures: string[] = [];
    persist.onWriteFailure((f) => failures.push(f.reason));
    storage.quota = 10;
    audit.logEvent('login', 'one more');
    expect(audit.getEvents()).toHaveLength(21);
    expect(failures).toEqual(['full']);
  });
});
