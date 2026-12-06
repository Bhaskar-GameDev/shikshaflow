import { Cloud, CloudOff, LoaderCircle, TriangleAlert } from 'lucide-react';
import { serverMode } from '../lib/schoolServer';
import { flush, useServerSync } from '../lib/serverSync';

/**
 * What the school server really has. Only shown in school-server mode; the phone-only build says
 * nothing about syncing, because nothing is uploaded.
 */
export function SyncBadge() {
  const s = useServerSync();
  if (!serverMode() || !s.active) return null;
  const blocked = Object.keys(s.blocked).length;
  const waiting = s.pending.length;
  let icon = <Cloud size={14} aria-hidden />;
  let text = 'On school server';
  let tone = 'bg-white/15';
  let title = s.lastSyncAt ? `Everything on this phone is on the school server (checked ${new Date(s.lastSyncAt).toLocaleTimeString()}).` : 'Connected to the school server.';
  if (s.needsLogin) {
    icon = <CloudOff size={14} aria-hidden />;
    text = waiting ? `${waiting} class${waiting === 1 ? '' : 'es'} waiting` : 'Offline login';
    tone = 'bg-warn';
    title = 'You logged in without a connection. Changes are saved on this phone; log out and log in again when online to upload them.';
  } else if (s.offline) {
    icon = <CloudOff size={14} aria-hidden />;
    text = waiting ? `${waiting} class${waiting === 1 ? '' : 'es'} waiting` : 'Server offline';
    tone = 'bg-warn';
    title = 'No connection to the school server. Changes are saved on this phone and will be uploaded when the connection returns.';
  } else if (s.busy || waiting) {
    icon = <LoaderCircle size={14} className="animate-spin" aria-hidden />;
    text = 'Saving to server…';
    title = `Uploading: ${s.pending.join(', ') || 'checking for changes'}`;
  } else if (blocked || s.error) {
    icon = <TriangleAlert size={14} aria-hidden />;
    text = blocked ? `${blocked} not on server` : 'Server problem';
    tone = 'bg-warn';
    title = blocked ? Object.entries(s.blocked).map(([l, m]) => `Class ${l}: ${m}`).join('\n') : s.error ?? '';
  }
  return (
    <button type="button" onClick={() => void flush()} title={title} className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold ${tone}`} role="status" aria-label={`${text}. ${title}`}>
      {icon}
      <span className="hidden sm:inline">{text}</span>
    </button>
  );
}
