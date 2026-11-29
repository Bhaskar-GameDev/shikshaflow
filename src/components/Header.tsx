import { CloudUpload, Menu, Mic, Timer, Wifi, WifiOff } from 'lucide-react';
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
  onSwitchClass: (label: string) => void;
  onToggleOnline: () => void;
  onOpenMenu: () => void;
}

/** Compact top bar: class switcher, time saved today, online/offline, menu. */
export function Header(props: HeaderProps) {
  const { online, pendingSync, syncing } = props;
  return (
    <header className="shrink-0 bg-gradient-to-r from-ink to-[#1e40af] text-white shadow-md">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/20" aria-hidden>
          <Mic size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-extrabold leading-tight tracking-tight">ShikshaFlow</h1>
          <label className="sr-only" htmlFor="class-switch">
            Class
          </label>
          {props.classLabels.length > 0 ? (
            <select
              id="class-switch"
              value={props.classLabel}
              onChange={(e) => props.onSwitchClass(e.target.value)}
              className="mt-0.5 rounded-full border-0 bg-white py-0.5 pl-2.5 pr-7 text-xs font-bold text-ink"
            >
              {props.classLabels.map((l) => (
                <option key={l} value={l}>
                  Class {l}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-xs text-white/80">No class yet</p>
          )}
        </div>

        <span
          className="inline-flex min-h-9 items-center gap-1 rounded-full bg-confirm px-2.5 text-xs font-bold text-white"
          title="Estimated paperwork time saved today"
          aria-live="polite"
        >
          <Timer size={14} aria-hidden />
          {formatSaved(props.timeSavedSeconds)} saved
        </span>

        {pendingSync > 0 && (
          <span className="hidden min-h-9 items-center gap-1 rounded-full bg-warn px-2.5 text-xs font-bold text-white sm:inline-flex" role="status">
            <CloudUpload size={14} aria-hidden />
            {syncing ? 'Syncing…' : `${pendingSync} to sync`}
          </span>
        )}

        <button
          type="button"
          onClick={props.onToggleOnline}
          aria-pressed={props.onlineSetting}
          title={
            !props.browserOnline
              ? 'This device has no connection'
              : online
                ? 'Online - tap to simulate going offline'
                : `Offline - ${pendingSync} change(s) queued. Tap to reconnect`
          }
          className={`relative inline-flex h-10 w-10 items-center justify-center rounded-lg ${online ? 'bg-white/15 hover:bg-white/25' : 'bg-warn hover:bg-warn-dark'}`}
        >
          {online ? <Wifi size={18} aria-hidden /> : <WifiOff size={18} aria-hidden />}
          {pendingSync > 0 && (
            <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-warn px-1 text-[10px] font-bold sm:hidden">
              {pendingSync}
            </span>
          )}
          <span className="sr-only">{online ? 'Online' : 'Offline'}</span>
        </button>
        <button type="button" onClick={props.onOpenMenu} className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-white/15 hover:bg-white/25">
          <Menu size={20} aria-hidden />
          <span className="sr-only">Menu</span>
        </button>
      </div>
    </header>
  );
}
