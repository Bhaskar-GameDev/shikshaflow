import { CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import type { Toast } from '../store/useShikshaStore';

export function ToastView({ toast, onUndo, onClose }: { toast: Toast | null; onUndo?: () => void; onClose: () => void }) {
  if (!toast) return null;
  const tone =
    toast.tone === 'ok' ? 'bg-confirm text-white' : toast.tone === 'warn' ? 'bg-warn text-white' : 'bg-slate-800 text-white';
  const Icon = toast.tone === 'ok' ? CircleCheck : toast.tone === 'warn' ? TriangleAlert : Info;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-3 lg:bottom-6 lg:justify-end lg:px-6"
      role="status"
      aria-live="polite"
    >
      <div
        key={toast.id}
        className={`pointer-events-auto flex max-w-xl animate-slideUp items-center gap-3 rounded-xl py-1 pl-4 pr-1 text-sm font-semibold shadow-lg ${tone}`}
      >
        <Icon size={18} className="shrink-0" aria-hidden />
        <span className="py-2">{toast.text}</span>
        {onUndo && (
          <button type="button" className="min-h-11 px-2 font-bold underline" onClick={() => { onUndo(); onClose(); }}>
            Undo
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lg hover:bg-white/20"
        >
          <X size={18} aria-hidden />
          <span className="sr-only">Dismiss</span>
        </button>
      </div>
    </div>
  );
}
