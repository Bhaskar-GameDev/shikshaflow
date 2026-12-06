import { useEffect, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { ConfirmDialog } from './ConfirmDialog';
import { KeyRound, Pencil, Plus, School, Trash2, UserRound, X } from 'lucide-react';
import type { Auth, StaffDraft } from '../auth/useAuth';
import { ROLE_LABEL, type StaffUser } from '../auth/users';

const EMPTY: StaffDraft = { name: '', role: 'teacher', classes: [], pin: '' };

/** Headteacher only: add teachers, assign classes, reset PINs. */
export function StaffModal({ auth, open, classLabels, onClose, onSaved }: { auth: Auth; open: boolean; classLabels: string[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [draft, setDraft] = useState<StaffDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<StaffUser | null>(null);
  const dialogRef = useModalFocus<HTMLDivElement>(open, onClose);

  useEffect(() => {
    if (open) {
      setDraft(null);
      setError(null);
      setRemoving(null);
    }
  }, [open]);
  if (!open) return null;

  const edit = (u: StaffUser): void => {
    setDraft({ id: u.id, name: u.name, role: u.role, classes: u.classes, pin: '' });
    setError(null);
  };
  const save = async (): Promise<void> => {
    if (!draft) return;
    setSaving(true);
    const err = await auth.saveStaff(draft);
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    onSaved(draft.id ? `Saved ${draft.name.trim()}.` : `Added ${draft.name.trim()}.`);
    setDraft(null);
  };
  /** "Teacher, Class 6A, 3B" / "Headteacher, all classes": said in the confirmation so the wrong row is noticed before it is gone. */
  const describe = (u: StaffUser): string => `${ROLE_LABEL[u.role]}, ${u.role === 'teacher' ? (u.classes.length > 0 ? `Class ${u.classes.join(', ')}` : 'no class assigned') : 'all classes'}`;
  const remove = async (u: StaffUser): Promise<void> => {
    setRemoving(null);
    const err = await auth.removeStaff(u.id);
    if (err) setError(err);
    else onSaved(`Removed ${u.name}.`);
  };

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Staff and PINs"
        className="flex max-h-[92dvh] w-full max-w-lg animate-slideUp flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between bg-ink px-4 py-2 text-white">
          <h2 className="text-lg font-bold">Staff &amp; PINs</h2>
          <button type="button" onClick={onClose} className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/20">
            <X size={20} aria-hidden />
            <span className="sr-only">Close</span>
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {!draft ? (
            <>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {auth.users.map((u) => (
                  <li key={u.id} className="flex items-center gap-3 px-3 py-2.5">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${u.role === 'headteacher' ? 'bg-warn-soft text-amber-900' : 'bg-ink-soft text-ink'}`}>
                      {u.role === 'headteacher' ? <School size={16} aria-hidden /> : <UserRound size={16} aria-hidden />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-slate-800">
                        {u.name}
                        {u.id === auth.user?.id && <span className="ml-1 text-xs font-normal text-slate-500">(you)</span>}
                      </span>
                      <span className="block text-xs text-slate-600">
                        {ROLE_LABEL[u.role]}
                        {u.role === 'teacher' ? ` · Class ${u.classes.join(', ') || 'none'}` : ' · all classes'}
                      </span>
                    </span>
                    <button type="button" onClick={() => edit(u)} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-slate-100">
                      <Pencil size={16} aria-hidden />
                      <span className="sr-only">Edit {u.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setRemoving(u);
                      }}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-danger hover:bg-danger-soft"
                    >
                      <Trash2 size={16} aria-hidden />
                      <span className="sr-only">Remove {u.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {error && <p className="text-sm font-semibold text-red-800" role="alert">{error}</p>}
              <button type="button" onClick={() => setDraft({ ...EMPTY })} className="btn-primary min-h-11 w-full">
                <Plus size={18} aria-hidden />
                Add teacher
              </button>
              <p className="text-xs text-slate-500">
                Profiles and PINs live only on this phone. They keep colleagues out of each other's registers on a shared device; they
                are not online accounts.
              </p>
            </>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <label className="block">
                <span className="label">Name</span>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="e.g. Sunita Ma'am"
                  maxLength={40}
                  className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 px-3 text-sm focus:border-ink"
                />
              </label>
              <fieldset>
                <legend className="label">Role</legend>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {(['teacher', 'headteacher'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setDraft({ ...draft, role: r })}
                      aria-pressed={draft.role === r}
                      className={`min-h-11 rounded-lg border-2 text-sm font-bold ${draft.role === r ? 'border-ink bg-ink text-white' : 'border-slate-300 text-slate-700'}`}
                    >
                      {ROLE_LABEL[r]}
                    </button>
                  ))}
                </div>
              </fieldset>
              {draft.role === 'teacher' && (
                <fieldset>
                  <legend className="label">Classes</legend>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {classLabels.map((l) => {
                      const on = draft.classes.includes(l);
                      return (
                        <button
                          key={l}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setDraft({ ...draft, classes: on ? draft.classes.filter((c) => c !== l) : [...draft.classes, l] })}
                          className={`chip ${on ? 'border-ink bg-ink-soft text-ink' : 'border-slate-300 bg-white text-slate-600'}`}
                        >
                          Class {l}
                        </button>
                      );
                    })}
                    {classLabels.length === 0 && <span className="text-sm text-slate-500">Create a class first.</span>}
                  </div>
                </fieldset>
              )}
              <label className="block">
                <span className="label flex items-center gap-1">
                  <KeyRound size={14} aria-hidden />
                  {draft.id ? 'New PIN, 6 digits (leave empty to keep)' : 'PIN, 6 digits (4 also works)'}
                </span>
                <input
                  value={draft.pin}
                  onChange={(e) => setDraft({ ...draft, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                  inputMode="numeric"
                  type="password"
                  autoComplete="new-password"
                  placeholder="••••••"
                  className="mt-1 h-11 w-44 rounded-lg border-2 border-slate-300 px-3 text-center font-mono text-lg tracking-[0.4em] focus:border-ink"
                />
              </label>
              {error && <p className="text-sm font-semibold text-red-800" role="alert">{error}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => setDraft(null)} className="btn-ghost min-h-11 flex-1">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="btn-primary min-h-11 flex-1">
                  {draft.id ? 'Save' : 'Add teacher'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
    {/* Outside the backdrop above, so a tap on this dialog's own backdrop does not also close Staff & PINs. */}
    <ConfirmDialog
      open={removing !== null}
      title={removing ? `Remove ${removing.name}?` : ''}
      body={
        removing
          ? `${removing.name} (${describe(removing)}) will no longer be able to log in${auth.mode === 'server' ? '' : ' on this phone'}, and their PIN is deleted. The registers and the activity log they saved stay as they are. To let them in again you must add them again with a new PIN.`
          : ''
      }
      confirmLabel={removing ? `Remove ${removing.name}` : 'Remove'}
      tone="danger"
      onCancel={() => setRemoving(null)}
      onConfirm={() => removing && void remove(removing)}
    />
    </>
  );
}
