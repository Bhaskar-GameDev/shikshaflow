import { useEffect, useRef, type RefObject } from 'react';

/**
 * Keyboard and screen-reader behaviour every modal and drawer shares (SF-42): focus moves into the
 * dialog when it opens, Tab / Shift+Tab stay inside it, Escape closes it, and focus goes back to
 * the button that opened it. Without this a keyboard or switch user tabs "behind" the dialog into
 * a page they cannot see.
 *
 *   const ref = useModalFocus<HTMLDivElement>(open, onClose);
 *   <div ref={ref} role="dialog" aria-modal="true" aria-label="…">
 *
 * Pass `onClose` as null for a dialog that must not close on Escape. Mark the control that should
 * get focus first with `data-autofocus` (default: the dialog itself, so a phone does not pop its
 * keyboard open for the first text box).
 */

const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Open dialogs, oldest first. Only the top one answers Tab and Escape, so a confirm over a modal closes alone. */
const openDialogs: object[] = [];

/**
 * Which element Tab should land on, as an index into the dialog's tabbable elements.
 * `current` is the focused element's index, or -1 when focus is on the dialog itself or outside it.
 * Returns null when the browser's own Tab already does the right thing (moving between two elements inside).
 */
export function nextTabStop(count: number, current: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (backwards) return current <= 0 ? count - 1 : null;
  return current === -1 || current === count - 1 ? 0 : null;
}

function tabbables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) => !el.closest('[hidden], [inert], [aria-hidden="true"]') && el.getClientRects().length > 0,
  );
}

export function useModalFocus<T extends HTMLElement = HTMLDivElement>(open: boolean, onClose?: (() => void) | null): RefObject<T> {
  const ref = useRef<T>(null);
  // Kept in a ref so a caller passing a new arrow function each render does not re-run the effect (and lose the opener).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const root = ref.current;
    if (!root) return undefined;
    const token = {};
    openDialogs.push(token);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // An input with autoFocus inside the dialog already has focus: leave it there.
    if (!root.contains(document.activeElement)) {
      const first = root.querySelector<HTMLElement>('[data-autofocus]');
      if (first) first.focus();
      else {
        if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
        root.focus({ preventScroll: true });
      }
    }

    const onKey = (e: KeyboardEvent): void => {
      if (openDialogs[openDialogs.length - 1] !== token) return;
      if (e.key === 'Escape') {
        // A field inside the dialog that uses Escape itself (cancel an inline edit) calls preventDefault to keep the dialog open.
        if (!e.defaultPrevented && closeRef.current) {
          e.preventDefault();
          closeRef.current();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const items = tabbables(root);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const target = nextTabStop(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (target !== null) {
        e.preventDefault();
        items[target].focus();
      }
    };
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
      const i = openDialogs.indexOf(token);
      if (i >= 0) openDialogs.splice(i, 1);
      // Back to the button that opened the dialog, unless it is gone or focus was deliberately moved elsewhere on the page.
      const active = document.activeElement;
      const lost = !active || active === document.body || root.contains(active) || !active.isConnected;
      if (opener && opener.isConnected && lost) opener.focus({ preventScroll: true });
    };
  }, [open]);

  return ref;
}
