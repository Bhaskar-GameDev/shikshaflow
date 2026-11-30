import { ChevronDown, CloudUpload, Menu, Timer, Wifi, WifiOff } from 'lucide-react';
import { formatSaved } from '../lib/timeSaved';

interface HeaderProps {
  classLabel: string;
  classLabels: string[];
  online: boolean;
  /** False when the device itself has lost its connection (independent of the manual toggle). */
  browserOnline: boolean;
  onlineSetting: boolean;
  pendingSync: number;
  syncing: boolean;
  timeSavedSeconds: number;
  /** Who is logged in, for the greeting. */
  userName?: string;
  onSwitchClass: (label: string) => void;
  onToggleOnline: () => void;
  onOpenMenu: () => void;
}

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * Plain top bar for first-time users: a greeting, the class (big and obviously tappable),
 * connection status in words, and a labelled Menu button.
 */
export function Header(props: HeaderProps) {
  const { online, pendingSync, syncing } = props;
  const status = !online
    ? { text: pendingSync > 0 ? `Offline · ${pendingSync} waiting` : 'Offline', cls: 'bg-warn text-white', icon: <WifiOff size={14} aria-hidden /> }
    : pendingSync > 0
      ? { text: syncing ? 'Sending…' : `${pendingSync} to send`, cls: 'bg-white/20 text-white', icon: <CloudUpload size={14} aria-hidden /> }
      : { text: 'Online', cls: 'bg-white/15 text-white/90', icon: <Wifi size={14} aria-hidden /> };

  return (
    <header className="shrink-0 bg-ink text-white shadow-md">
      <div className="flex items-center gap-2 px-3 pb-2.5 pt-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-white/80">
            {greeting()}
            {props.userName ? `, ${props.userName}` : ''}
          </p>
          {props.classLabels.length > 1 ? (
            <label className="relative mt-0.5 inline-flex items-center">
              <span className="sr-only">Choose class</span>
              <select
                value={props.classLabel}
                onChange={(e) => props.onSwitchClass(e.target.value)}
                className="h-9 appearance-none rounded-lg bg-white py-0 pl-3 pr-8 text-base font-extrabold text-ink"
              >
                {props.classLabels.map((l) => (
                  <option key={l} value={l}>
                    Class {l}
                  </option>
                ))}
              </select>
              <ChevronDown size={18} className="pointer-events-none absolute right-2 text-ink" aria-hidden />
            </label>
          ) : (
            <h1 className="text-lg font-extrabold leading-tight">{props.classLabel ? `Class ${props.classLabel}` : 'ShikshaFlow'}</h1>
          )}
        </div>

        {props.timeSavedSeconds > 0 && (
          <span className="hidden min-h-9 items-center gap-1 rounded-full bg-confirm px-2.5 text-xs font-bold sm:inline-flex" title="Estimated paperwork time saved today">
            <Timer size={14} aria-hidden />
            {formatSaved(props.timeSavedSeconds)} saved
          </span>
        )}

        <button
          type="button"
          onClick={props.onToggleOnline}
          aria-pressed={props.onlineSetting}
          title={
            !props.browserOnline
              ? 'This phone has no internet. Your work is saved on the phone.'
              : online
                ? 'Online. Tap to work offline.'
                : 'Offline. Your work is saved on the phone. Tap to go online.'
          }
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold ${status.cls}`}
          role="status"
        >
          {status.icon}
          {status.text}
        </button>

        <button
          type="button"
          onClick={props.onOpenMenu}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-sm font-bold hover:bg-white/25"
        >
          <Menu size={20} aria-hidden />
          <span>Menu</span>
        </button>
      </div>
    </header>
  );
}
