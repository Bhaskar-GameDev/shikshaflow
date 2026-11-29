import { useCallback, useEffect, useRef, useState } from 'react';
import { uid } from '../lib/dates';
import { logEvent } from '../lib/audit';
import {
  LOCKOUT_MS,
  MAX_ATTEMPTS,
  demoUsers,
  hashPin,
  isValidPin,
  loadSessionUserId,
  loadUsers,
  saveSessionUserId,
  saveUsers,
  verifyPin,
  ROLE_LABEL,
  type Role,
  type StaffUser,
} from './users';

export type LoginResult = { ok: true } | { ok: false; reason: 'wrong' | 'locked'; attemptsLeft: number; lockedForMs: number };

export interface StaffDraft {
  id?: string;
  name: string;
  role: Role;
  classes: string[];
  /** Required for a new user; leave empty to keep an existing user's PIN. */
  pin: string;
}

export function useAuth() {
  const [users, setUsers] = useState<StaffUser[]>(loadUsers);
  const [ready, setReady] = useState(users.length > 0);
  const [sessionId, setSessionId] = useState<string | null>(loadSessionUserId);
  const failures = useRef(new Map<string, { count: number; until: number }>());

  // First launch on this device: create the demo staff room.
  useEffect(() => {
    if (users.length > 0) return;
    let cancelled = false;
    void demoUsers().then((list) => {
      if (cancelled) return;
      saveUsers(list);
      setUsers(list);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [users.length]);

  const persist = useCallback((next: StaffUser[]) => {
    saveUsers(next);
    setUsers(next);
  }, []);

  const user = users.find((u) => u.id === sessionId) ?? null;

  const login = useCallback(
    async (id: string, pin: string): Promise<LoginResult> => {
      const target = users.find((u) => u.id === id);
      const f = failures.current.get(id) ?? { count: 0, until: 0 };
      const now = Date.now();
      if (f.until > now) return { ok: false, reason: 'locked', attemptsLeft: 0, lockedForMs: f.until - now };
      const who = { name: target?.name ?? 'Unknown', role: target ? ROLE_LABEL[target.role] : '' };
      if (target && (await verifyPin(target, pin))) {
        failures.current.delete(id);
        logEvent('login', `${target.name} logged in`, { actor: who });
        saveSessionUserId(id);
        setSessionId(id);
        return { ok: true };
      }
      const count = f.count + 1;
      const locked = count >= MAX_ATTEMPTS;
      failures.current.set(id, { count: locked ? 0 : count, until: locked ? now + LOCKOUT_MS : 0 });
      logEvent(locked ? 'lockout' : 'login_failed', locked ? `${who.name}: locked after ${MAX_ATTEMPTS} wrong PINs` : `Wrong PIN for ${who.name}`, { actor: who });
      return locked
        ? { ok: false, reason: 'locked', attemptsLeft: 0, lockedForMs: LOCKOUT_MS }
        : { ok: false, reason: 'wrong', attemptsLeft: MAX_ATTEMPTS - count, lockedForMs: 0 };
    },
    [users],
  );

  const logout = useCallback(() => {
    if (sessionId) {
      const u = users.find((x) => x.id === sessionId);
      if (u) logEvent('logout', `${u.name} logged out`, { actor: { name: u.name, role: ROLE_LABEL[u.role] } });
    }
    saveSessionUserId(null);
    setSessionId(null);
  }, [sessionId, users]);

  /** Adds or edits a staff member. Returns an error message, or null on success. */
  const saveStaff = useCallback(
    async (draft: StaffDraft): Promise<string | null> => {
      const name = draft.name.trim();
      if (name.length < 2) return 'Enter a name.';
      if (users.some((u) => u.id !== draft.id && u.name.toLowerCase() === name.toLowerCase())) return 'Someone with that name already exists.';
      const existing = draft.id ? users.find((u) => u.id === draft.id) : undefined;
      if (!existing && !isValidPin(draft.pin)) return 'Set a 4-digit PIN.';
      if (draft.pin && !isValidPin(draft.pin)) return 'PIN must be exactly 4 digits.';
      if (draft.role === 'teacher' && draft.classes.length === 0) return 'Assign at least one class.';
      if (existing?.role === 'headteacher' && draft.role !== 'headteacher' && users.filter((u) => u.role === 'headteacher').length === 1) {
        return 'Keep at least one headteacher.';
      }
      const id = existing?.id ?? uid('u');
      const pinHash = draft.pin ? await hashPin(id, draft.pin) : existing!.pinHash;
      const next: StaffUser = { id, name, role: draft.role, classes: draft.role === 'teacher' ? draft.classes : [], pinHash };
      persist(existing ? users.map((u) => (u.id === id ? next : u)) : [...users, next]);
      const changes = existing
        ? [
            existing.name !== name ? `Name: ${existing.name} → ${name}` : '',
            existing.role !== next.role ? `Role: ${ROLE_LABEL[existing.role]} → ${ROLE_LABEL[next.role]}` : '',
            existing.classes.join(',') !== next.classes.join(',') ? `Classes: ${existing.classes.join(', ') || '-'} → ${next.classes.join(', ') || '-'}` : '',
            draft.pin ? 'PIN reset' : '',
          ].filter(Boolean)
        : [`${ROLE_LABEL[next.role]}${next.classes.length ? `, Class ${next.classes.join(', ')}` : ''}`];
      logEvent('staff_change', existing ? `Edited staff: ${name}` : `Added staff: ${name}`, { details: changes.map((text) => ({ text })) });
      return null;
    },
    [users, persist],
  );

  const removeStaff = useCallback(
    (id: string): string | null => {
      const target = users.find((u) => u.id === id);
      if (!target) return null;
      if (id === sessionId) return 'You cannot remove yourself while logged in.';
      if (target.role === 'headteacher' && users.filter((u) => u.role === 'headteacher').length === 1) return 'Keep at least one headteacher.';
      persist(users.filter((u) => u.id !== id));
      logEvent('staff_change', `Removed staff: ${target.name}`);
      return null;
    },
    [users, persist, sessionId],
  );

  /** Keeps teachers' class lists in step when the headteacher renames or deletes a class. */
  const renameClassForStaff = useCallback(
    (oldLabel: string, newLabel: string | null) => {
      if (!users.some((u) => u.classes.includes(oldLabel))) return;
      persist(
        users.map((u) =>
          u.classes.includes(oldLabel)
            ? { ...u, classes: newLabel ? u.classes.map((c) => (c === oldLabel ? newLabel : c)) : u.classes.filter((c) => c !== oldLabel) }
            : u,
        ),
      );
    },
    [users, persist],
  );

  return { ready, users, user, login, logout, saveStaff, removeStaff, renameClassForStaff };
}

export type Auth = ReturnType<typeof useAuth>;
