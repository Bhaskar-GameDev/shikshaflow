import { useRef } from 'react';
import { ChevronDown, CloudUpload, Cpu, Download, GraduationCap, Mic, Settings as SettingsIcon, Sparkles, Upload, Wifi, WifiOff } from 'lucide-react';

interface HeaderProps {
  classLabel: string;
  online: boolean;
  /** False when the device itself has lost its connection (independent of the manual toggle). */
  browserOnline: boolean;
  onlineSetting: boolean;
  pendingSync: number;
  syncing: boolean;
  usingGroq: boolean;
  onToggleOnline: () => void;
  onUpload: (file: File) => void;
  onExport: () => void;
  onOpenSettings: () => void;
  onOpenManage: (tab?: 'students' | 'classes') => void;
}

export function Header(props: HeaderProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const { online, pendingSync, syncing } = props;
  const syncBadge =
    pendingSync > 0 ? (
      <span
        className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-warn px-3 text-xs font-bold text-white"
        role="status"
        aria-live="polite"
      >
        <CloudUpload size={14} aria-hidden />
        {syncing ? `Syncing (${pendingSync})…` : `Pending Sync (${pendingSync})`}
      </span>
    ) : null;

  return (
    <header className="shrink-0 bg-gradient-to-r from-ink to-[#1e40af] text-white shadow-md">
      <div className="flex items-center gap-2 px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/20 sm:flex" aria-hidden>
            <Mic size={20} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="text-lg font-extrabold leading-tight tracking-tight sm:text-xl">ShikshaFlow</h1>
              <button
                type="button"
                onClick={() => props.onOpenManage('classes')}
                title="Switch or manage classes"
                className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-ink shadow-sm transition-all hover:bg-ink-soft"
              >
                {props.classLabel ? `Class ${props.classLabel}` : 'Set up class'}
                <ChevronDown size={13} aria-hidden />
              </button>
              <span
                className="hidden items-center gap-1 rounded-md border border-white/30 px-2 py-0.5 text-xs font-semibold text-white/90 md:inline-flex"
                title={props.usingGroq ? 'Groq LLM parser is active' : 'Zero-key local parser - works fully offline'}
              >
                {props.usingGroq ? <Sparkles size={12} aria-hidden /> : <Cpu size={12} aria-hidden />}
                {props.usingGroq ? 'Groq parser' : 'Local parser'}
              </span>
            </div>
            <p className="hidden truncate text-xs text-white/75 sm:block">
              Voice-first school paperwork agent · speak, review the diff, confirm
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <span className="hidden sm:inline-flex">{syncBadge}</span>
          <button
            type="button"
            onClick={props.onToggleOnline}
            aria-pressed={props.onlineSetting}
            title={
              !props.browserOnline
                ? 'This device has no connection'
                : online
                  ? 'Online - tap to simulate going offline'
                  : 'Offline - commits are queued. Tap to reconnect'
            }
            className={`inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-lg px-3 text-sm font-bold transition-colors ${
              online ? 'bg-confirm text-white hover:bg-confirm-dark' : 'bg-warn text-white hover:bg-warn-dark'
            }`}
          >
            {online ? <Wifi size={18} aria-hidden /> : <WifiOff size={18} aria-hidden />}
            <span className="hidden sm:inline">{online ? 'Online' : 'Offline'}</span>
            <span className="sr-only sm:hidden">{online ? 'Online' : 'Offline'}</span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) props.onUpload(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-lg bg-white/15 px-3 text-sm font-semibold hover:bg-white/25"
            title="Upload your own .xlsx workbook"
          >
            <Upload size={18} aria-hidden />
            <span className="hidden xl:inline">Upload .xlsx</span>
            <span className="sr-only xl:hidden">Upload .xlsx</span>
          </button>
          <button
            type="button"
            onClick={props.onExport}
            className="inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-lg bg-white/15 px-3 text-sm font-semibold hover:bg-white/25"
            title="Export the whole workbook as .xlsx"
          >
            <Download size={18} aria-hidden />
            <span className="hidden xl:inline">Export .xlsx</span>
            <span className="sr-only xl:hidden">Export .xlsx</span>
          </button>
          <button
            type="button"
            onClick={props.onOpenSettings}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg bg-white/15 hover:bg-white/25"
            title="Settings"
          >
            <SettingsIcon size={18} aria-hidden />
            <span className="sr-only">Settings</span>
          </button>
          <button
            type="button"
            onClick={() => props.onOpenManage('students')}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-white/15 px-3 text-sm font-semibold hover:bg-white/25"
            title="Manage classes, students, and subjects"
          >
            <GraduationCap size={18} aria-hidden />
            <span className="hidden sm:inline">Manage</span>
            <span className="sr-only sm:hidden">Manage</span>
          </button>
        </div>
      </div>
      {syncBadge && <div className="flex justify-center px-3 pb-2 sm:hidden">{syncBadge}</div>}
    </header>
  );
}
