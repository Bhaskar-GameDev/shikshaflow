import { useState } from 'react';
import { BookOpen, GraduationCap, Users } from 'lucide-react';
import type { ShikshaStore } from '../store/useShikshaStore';
import { validateClassLabel } from '../lib/validation';

interface Props {
  store: ShikshaStore;
  onOpenManage: () => void;
}

/**
 * Shown in the left panel whenever the active class has no students.
 * Step 1: pick a class name (uses store.createClass which saves + switches automatically).
 * Step 2: a prompt to open the Manage modal to add students.
 */
export function SetupWizard({ store, onOpenManage }: Props) {
  const [className, setClassName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const hasClass = store.workbook.classLabel.trim().length > 0;

  const handleCreate = () => {
    const err = validateClassLabel(
      className,
      store.classList.map((c) => c.label),
    );
    if (err) {
      setError(err);
      return;
    }
    store.createClass(className.trim());
    setClassName('');
    setError(null);
  };

  if (hasClass) {
    // Class created but no students yet
    return (
      <section className="card p-4 space-y-3" aria-label="Add students">
        <div className="flex items-center gap-2">
          <Users size={20} className="text-ink shrink-0" aria-hidden />
          <h2 className="text-base font-bold text-ink">Class {store.workbook.classLabel} — no students yet</h2>
        </div>
        <p className="text-sm text-slate-600">
          Add your students so the voice agent can mark attendance, record marks, and send SMS to parents.
        </p>
        <button type="button" onClick={onOpenManage} className="btn-primary w-full min-h-12">
          <Users size={18} aria-hidden />
          Add students in Manage
        </button>
        <p className="text-xs text-slate-500 text-center">
          Or just start speaking — the agent will add students from your commands automatically.
        </p>
      </section>
    );
  }

  return (
    <section className="card p-4 space-y-4" aria-label="Class setup">
      <div className="flex items-center gap-2">
        <GraduationCap size={20} className="text-ink shrink-0" aria-hidden />
        <h2 className="text-base font-bold text-ink">Get started — create your class</h2>
      </div>
      <p className="text-sm text-slate-600">
        Enter your class name or section. Students and sheets will be set up in the next step.
      </p>

      {/* Quick pick or custom */}
      <div>
        <p className="label mb-1.5">Quick pick</p>
        <div className="flex flex-wrap gap-2">
          {['6A', '6B', '7A', '7B', '8A', '8B', '9A', '10A'].map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => store.createClass(label)}
              aria-label={`Create Class ${label}`}
              className="min-h-11 min-w-11 rounded-lg border-2 border-slate-300 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700 hover:border-ink hover:bg-ink-soft transition-colors"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="class-name" className="label">
          Or enter custom name <span className="text-danger">*</span>
        </label>
        <div className="flex gap-2 mt-1">
          <input
            id="class-name"
            type="text"
            maxLength={20}
            value={className}
            onChange={(e) => { setClassName(e.target.value); setError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); }}
            placeholder="e.g. Class 11 Science"
            aria-invalid={!!error}
            className={`flex-1 rounded-lg border-2 p-3 text-sm focus:outline-none ${
              error ? 'border-danger bg-danger-soft/30' : 'border-slate-300 focus:border-ink'
            }`}
          />
          <button
            type="button"
            disabled={!className.trim()}
            onClick={handleCreate}
            className="btn-primary px-5 min-h-12"
          >
            <BookOpen size={18} aria-hidden />
            Create
          </button>
        </div>
        {error && <p className="mt-1 text-xs font-medium text-danger">{error}</p>}
      </div>

      {store.classList.length > 0 && (
        <div className="border-t border-slate-200 pt-3">
          <p className="label mb-2">Or switch to an existing class</p>
          <div className="space-y-1.5">
            {store.classList.map((cls) => (
              <button
                key={cls.label}
                type="button"
                onClick={() => store.switchClass(cls.label)}
                className="flex w-full items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-left hover:border-ink hover:bg-ink-soft"
              >
                <GraduationCap size={16} className="text-ink shrink-0" />
                <span className="text-sm font-bold text-slate-800">Class {cls.label}</span>
                <span className="ml-auto text-xs text-slate-500">Switch →</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
