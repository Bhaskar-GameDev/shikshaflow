import { useId } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocus } from '../hooks/useModalFocus';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  tone: 'danger' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * In-app confirmation (native confirm() is blocked in many embedded browsers).
 * Rendered straight under <body>, so it can be used from inside any modal or scrolling panel without
 * being clipped by it, and a tap on its backdrop cancels only this question, not the modal behind it.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, onCancel } = props;
  const id = useId();
  // Focus starts on Cancel (data-autofocus), so a stray Enter never confirms; Tab stays inside; Escape cancels.
  const ref = useModalFocus<HTMLDivElement>(open, onCancel);

  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center"
      onClick={(e) => {
        // React events bubble to the component that rendered the dialog, even through the portal.
        e.stopPropagation();
        onCancel();
      }}
    >
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        className="w-full max-w-md animate-slideUp rounded-2xl bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={`${id}-title`} className="text-lg font-bold text-slate-900">
          {props.title}
        </h2>
        <p id={`${id}-body`} className="mt-2 text-sm leading-relaxed text-slate-600">
          {props.body}
        </p>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button data-autofocus type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={props.tone === 'danger' ? 'btn bg-danger text-white hover:bg-danger-dark' : 'btn-primary'}
            onClick={props.onConfirm}
          >
            {props.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
