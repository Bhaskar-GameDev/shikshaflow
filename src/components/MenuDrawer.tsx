import { useEffect, useRef } from 'react';
import { BarChart3, Download, History, KeyRound, LogOut, School, UsersRound, GraduationCap, MessageSquareText, Settings, Sparkles, Table2, Trash2, Upload, X } from 'lucide-react';

export type Panel = 'sheet' | 'reports' | 'sms';

interface MenuDrawerProps {
  open: boolean;
  queuedSms: number;
  onClose: () => void;
  onOpenPanel: (panel: Panel) => void;
  onManage: () => void;
  onStudents: () => void;
  onHeadteacher: () => void;
  onSettings: () => void;
  onUpload: (file: File) => void;
  onExport: () => void;
  onLoadDemo: () => void;
  onClear: () => void;
  onStaff: () => void;
  onActivity: () => void;
  onLogout: () => void;
  userName: string;
  isHeadteacher: boolean;
}

/** Everything that isn't "speak and confirm" lives here, off the main screen. */
export function MenuDrawer(props: MenuDrawerProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!props.open) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.open, props.onClose]);
  if (!props.open) return null;

  const item = (icon: React.ReactNode, label: string, onClick: () => void, extra?: string, danger = false, keepOpen = false) => (
    <button
      type="button"
      onClick={() => {
        onClick();
        if (!keepOpen) props.onClose();
      }}
      className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-semibold hover:bg-slate-100 ${danger ? 'text-danger' : 'text-slate-800'}`}
    >
      <span aria-hidden>{icon}</span>
      <span className="flex-1">{label}</span>
      {extra && <span className="rounded-full bg-warn px-2 py-0.5 text-xs font-bold text-white">{extra}</span>}
    </button>
  );

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={props.onClose} role="presentation">
      <nav
        className="flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
        aria-label="Menu"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <span className="min-w-0">
            <span className="block truncate text-base font-bold text-ink">{props.userName}</span>
            <span className="block text-xs text-slate-500">{props.isHeadteacher ? 'Headteacher · all classes' : 'Teacher'}</span>
          </span>
          <button type="button" onClick={props.onClose} className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-slate-100">
            <X size={18} aria-hidden />
            <span className="sr-only">Close menu</span>
          </button>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {props.isHeadteacher && item(<School size={18} />, 'Headteacher view', props.onHeadteacher)}
          {item(<UsersRound size={18} />, 'Students & profiles', props.onStudents)}
          {item(<Table2 size={18} />, 'Live register', () => props.onOpenPanel('sheet'))}
          {item(<MessageSquareText size={18} />, 'Parent messages', () => props.onOpenPanel('sms'), props.queuedSms > 0 ? String(props.queuedSms) : undefined)}
          {item(<BarChart3 size={18} />, 'Reports', () => props.onOpenPanel('reports'))}
          {item(<History size={18} />, 'Activity log', props.onActivity)}
          <hr className="my-2 border-slate-200" />
          {item(<GraduationCap size={18} />, props.isHeadteacher ? 'Classes & students' : 'My students', props.onManage)}
          {props.isHeadteacher && item(<KeyRound size={18} />, 'Staff & PINs', props.onStaff)}
          {props.isHeadteacher && item(<Upload size={18} />, 'Upload .xlsx register', () => fileInput.current?.click(), undefined, false, true)}
          {item(<Download size={18} />, 'Export for portal (.xlsx)', props.onExport)}
          {item(<Settings size={18} />, props.isHeadteacher ? 'Settings · Wispr key' : 'Settings', props.onSettings)}
          <hr className="my-2 border-slate-200" />
          {props.isHeadteacher && item(<Sparkles size={18} />, 'Load demo classes', props.onLoadDemo)}
          {props.isHeadteacher && item(<Trash2 size={18} />, 'Clear register', props.onClear, undefined, true)}
          {item(<LogOut size={18} />, 'Switch user / log out', props.onLogout)}
        </div>
        <input
          ref={fileInput}
          type="file"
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
  );
}
