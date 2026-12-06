import './setup';
import { it } from 'vitest';
import { logEvent, getEvents, setAuditActor, AUDIT_KEY } from '/home/user/shikshaflow/src/lib/audit';
const L = (...a: unknown[]) => console.log('[AUDIT]', ...a);
it('cap and quota behaviour', () => {
  setAuditActor('T', 'Teacher');
  for (let i = 0; i < 3005; i++) logEvent('cell_edit', `e${i}`);
  const ev = getEvents();
  L('in memory', ev.length, 'newest', ev[0].summary, 'oldest kept', ev[ev.length - 1].summary);
  L('stored', JSON.parse(localStorage.getItem(AUDIT_KEY)!).length, 'chars', localStorage.getItem(AUDIT_KEY)!.length);
  // quota: storage nearly full -> one more event halves the log
  (localStorage as any).quota = localStorage.getItem(AUDIT_KEY)!.length + AUDIT_KEY.length + 50;
  logEvent('commit', 'one more', { details: [{ text: 'x'.repeat(3000) }] });
  L('after quota hit: memory', getEvents().length, 'stored', JSON.parse(localStorage.getItem(AUDIT_KEY)!).length);
  (localStorage as any).quota = Infinity;
  // ids are not unique-guaranteed / no integrity: anyone can rewrite
  L('event has no signature/hash chain fields:', Object.keys(getEvents()[0]).join(','));
});
