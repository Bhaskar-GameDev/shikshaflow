import { useRef, useState } from 'react';
import { Download, History, KeyRound, LogOut, School, GraduationCap, Settings, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useModalFocus } from '../hooks/useModalFocus';
import { demoLoadWarning } from '../lib/confirmText';
import { serverInfo, serverMode } from '../lib/schoolServer';
import { loadClassList } from '../store/storage';
import { ConfirmDialog } from './ConfirmDialog';

export type Panel = 'sheet' | 'reports' | 'sms';

interface MenuDrawerProps {
  open: boolean;
  onClose: () => void;
  onManage: () => void;
  onHeadteacher: () => void;
  onSettings: () => void;
  onUpload: (file: File) => void;
  onExport: () => void;
  onLoadDemo: () => void;
  /** Classes that exist now, for the "Load demo classes" warning. Left out: read from this phone's storage. */
  classLabels?: string[];
  onClear: () => void;
  onStaff: () => void;
  onActivity: () => void;
  onLogout: () => void;
  userName: string;
  isHeadteacher: boolean;
}

/** Account, class set-up and files. Daily tasks live on the home screen, not here. */
export function MenuDrawer(props: MenuDrawerProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [demoWarning, setDemoWarning] = useState<string | null>(null);
  const navRef = useModalFocus<HTMLElement>(props.open, props.onClose);
  /** One tap used to wipe real 6A / 3B (SF-28): ask first when a class with a demo class's name would be overwritten. Other classes are kept. */
  const requestDemo = (): void => {
    // On a real school server the store refuses the demo and says why; asking "replace?" first would be a false alarm.
    const refused = serverMode() && !serverInfo()?.demo;
    const warning = refused ? null : demoLoadWarning(props.classLabels ?? loadClassList().map((c) => c.label));
    if (warning) setDemoWarning(warning);
    else props.onLoadDemo();
  };
  // Rendered even while the drawer is closed: the drawer closes as the question opens.
  const confirmDemo = (
    <ConfirmDialog
      open={demoWarning !== null}
      title="Load demo classes?"
      body={demoWarning ?? ''}
      confirmLabel="Replace with demo classes"
      tone="danger"
      onCancel={() => setDemoWarning(null)}
      onConfirm={() => {
        setDemoWarning(null);
        props.onLoadDemo();
      }}
    />
  );
  if (!props.open) return confirmDemo;

  const item = (icon: React.ReactNode, label: string, onClick: () => void, extra?: string, danger = false, keepOpen = false) => (
    <button
      type="button"
      onClick={() => {
        onClick();
        if (!keepOpen) props.onClose();
      }}
      className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-semibold hover:bg-slate-100 ${danger ? 'text-danger' : 'text-slate-800'}`}
    >
      <span aria-hidden>{icon}</span>
      <span className="flex-1">{label}</span>
      {extra && <span className="rounded-full bg-warn px-2 py-0.5 text-xs font-bold text-white">{extra}</span>}
    </button>
  );

  return (
    <>
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={props.onClose} role="presentation">
      <nav
        ref={navRef}
        role="dialog"
        aria-modal="true"
        className="flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
        aria-label="Menu"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <span className="min-w-0">
            <span className="block truncate text-base font-bold text-ink">{props.userName}</span>
            <span className="block text-xs text-slate-500">{props.isHeadteacher ? 'Headteacher · all classes' : 'Teacher'}</span>
          </span>
          <button type="button" onClick={props.onClose} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-slate-100">
            <X size={18} aria-hidden />
            <span className="sr-only">Close menu</span>
          </button>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {props.isHeadteacher && item(<School size={18} />, 'School overview', props.onHeadteacher)}
          {item(<GraduationCap size={18} />, props.isHeadteacher ? 'Classes and students' : 'Add or remove students', props.onManage)}
          {props.isHeadteacher && item(<KeyRound size={18} />, 'Staff and PINs', props.onStaff)}
          {item(<History size={18} />, 'Activity log', props.onActivity)}
          <hr className="my-1 border-slate-200" />
          {props.isHeadteacher && item(<Upload size={18} />, 'Open an Excel register', () => fileInput.current?.click(), undefined, false, true)}
          {item(<Download size={18} />, 'Download as Excel', props.onExport)}
          {item(<Settings size={18} />, 'Settings', props.onSettings)}
          <hr className="my-1 border-slate-200" />
          {item(<LogOut size={18} />, 'Log out / switch teacher', props.onLogout)}
          {props.isHeadteacher && (
            <details className="mt-3 rounded-lg border border-slate-200">
              <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-slate-600">Demo data and reset</summary>
              <div className="px-1 pb-1">
                {item(<Sparkles size={18} />, 'Load demo classes…', requestDemo)}
                {item(<Trash2 size={18} />, 'Clear the whole register…', props.onClear, undefined, true)}
              </div>
            </details>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          aria-label="Excel register file to open"
          accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) props.onUpload(file);
            e.target.value = '';
            props.onClose();
          }}
        />
      </nav>
    </div>
    {confirmDemo}
    </>
  );
}
