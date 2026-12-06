import { ChevronDown, Menu, WifiOff } from 'lucide-react';
import { SyncBadge } from './SyncBadge';

interface HeaderProps {
  classLabel: string;
  classLabels: string[];
  /** False when the phone has no connection, or offline is being simulated. */
  online: boolean;
  /** Who is logged in on this shared phone. */
  userName?: string;
  onSwitchClass: (label: string) => void;
  onOpenMenu: () => void;
}

/** Top bar: which class, who is logged in, and the menu. Nothing else competes for attention. */
export function Header(props: HeaderProps) {
  return (
    <header className="shrink-0 bg-ink text-white shadow-md">
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {props.classLabels.length > 1 ? (
            <label className="relative inline-flex items-center">
              <span className="sr-only">Choose class</span>
              <select
                value={props.classLabel}
                onChange={(e) => props.onSwitchClass(e.target.value)}
                className="h-11 appearance-none rounded-lg bg-white py-0 pl-3 pr-9 text-base font-extrabold text-ink"
              >
                {props.classLabels.map((l) => (
                  <option key={l} value={l}>
                    Class {l}
                  </option>
                ))}
              </select>
              <ChevronDown size={18} className="pointer-events-none absolute right-2.5 text-ink" aria-hidden />
            </label>
          ) : (
            <h1 className="text-lg font-extrabold leading-tight">{props.classLabel ? `Class ${props.classLabel}` : 'ShikshaFlow'}</h1>
          )}
          {props.userName && <span className="min-w-0 truncate text-sm text-white/85">{props.userName}</span>}
        </div>

        <SyncBadge />
        {!props.online && (
          <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-warn px-3 text-xs font-bold" role="status" title="No internet. Your work is saved on this phone and uploaded later if this school has a server; speaking may be limited.">
            <WifiOff size={14} aria-hidden />
            Offline
          </span>
        )}

        <button
          type="button"
          onClick={props.onOpenMenu}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg bg-white/15 px-3 text-sm font-bold hover:bg-white/25"
        >
          <Menu size={20} aria-hidden />
          Menu
        </button>
      </div>
    </header>
  );
}
