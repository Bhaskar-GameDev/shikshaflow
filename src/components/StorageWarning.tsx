import { Download, TriangleAlert } from 'lucide-react';
import type { WriteFailure } from '../lib/persist';

interface Props {
  problem: WriteFailure | null;
  onBackup: () => void;
}

/**
 * Stays on screen while the browser is refusing to save (SF-16). It used to be a 4-second toast,
 * after which the app kept saying "Saved" while nothing was stored.
 */
export function StorageWarning({ problem, onBackup }: Props) {
  if (!problem) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-warn bg-warn-soft px-3 py-2 text-sm text-amber-900">
      <TriangleAlert size={18} className="shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 font-semibold">
        {problem.reason === 'full'
          ? "This phone's storage is full: the latest change was NOT saved."
          : 'This browser is not letting ShikshaFlow save (private mode?): changes will be lost when the page closes.'}
      </p>
      <button type="button" className="btn-primary min-h-10" onClick={onBackup}>
        <Download size={16} aria-hidden />
        Download backup
      </button>
    </div>
  );
}
