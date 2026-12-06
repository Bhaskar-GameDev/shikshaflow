import { useCallback, useEffect, useState } from 'react';
import { uid } from '../lib/dates';
import { logEvent } from '../lib/audit';
import { serverMode } from '../lib/schoolServer';
import { useServerAuth } from './useServerAuth';
import {
  MAX_ATTEMPTS,
  afterWrongPin,
  demoUsers,
  hashPin,
  isValidPin,
  PIN_RULE,
  loadPinFailures,
  loadSessionUserId,
  loadUsers,
  lockedForMs,
  savePinFailures,
  saveSessionUserId,
  saveUsers,
  verifyPin,
  ROLE_LABEL,
  type PinFailure,
  type Role,
  type StaffUser,
} from './users';

export type LoginResult =
  | { ok: true }
  | { ok: false; reason: 'wrong' | 'locked'; attemptsLeft: number; lockedForMs: number }
  | { ok: false; reason: 'offline'; message: string; attemptsLeft: number; lockedForMs: number };

export interface StaffDraft {
  id?: string;
  name: string;
  role: Role;
  classes: string[];
  /** Required for a new user; leave empty to keep an existing user's PIN. */
  pin: string;
}

/** Wrong-PIN counts are read from the phone each time, so a reload or a second tab does not reset them (SF-15). */
function setPinFailure(id: string, f: PinFailure | null): void {
  const all = loadPinFailures();
  if (f) all[id] = f;
  else delete all[id];
  savePinFailures(all);
}

function useLocalAuth(): Auth {
  const [users, setUsers] = useState<StaffUser[]>(loadUsers);
  const [ready, setReady] = useState(users.length > 0);
  const [sessionId, setSessionId] = useState<string | null>(loadSessionUserId);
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
      const f = loadPinFailures()[id];
      const now = Date.now();
      const wait = lockedForMs(f, now);
      if (wait > 0) return { ok: false, reason: 'locked', attemptsLeft: 0, lockedForMs: wait };
      const who = { name: target?.name ?? 'Unknown', role: target ? ROLE_LABEL[target.role] : '' };
      if (target && (await verifyPin(target, pin))) {
        setPinFailure(id, null);
        logEvent('login', `${target.name} logged in`, { actor: who });
        saveSessionUserId(id);
        setSessionId(id);
        return { ok: true };
      }
      const next = afterWrongPin(f, now);
      setPinFailure(id, next);
      const locked = next.until > 0;
      logEvent(locked ? 'lockout' : 'login_failed', locked ? `${who.name}: locked after ${MAX_ATTEMPTS} wrong PINs` : `Wrong PIN for ${who.name}`, { actor: who });
      return locked
        ? { ok: false, reason: 'locked', attemptsLeft: 0, lockedForMs: next.until - now }
        : { ok: false, reason: 'wrong', attemptsLeft: MAX_ATTEMPTS - next.count, lockedForMs: 0 };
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
      if (!existing && !isValidPin(draft.pin)) return `Set a PIN. ${PIN_RULE}`;
      if (draft.pin && !isValidPin(draft.pin)) return PIN_RULE;
      if (draft.role === 'teacher' && draft.classes.length === 0) return 'Assign at least one class.';
      if (existing?.role === 'headteacher' && draft.role !== 'headteacher' && users.filter((u) => u.role === 'headteacher').length === 1) {
        return 'Keep at least one headteacher.';
      }
      const id = existing?.id ?? uid('u');
      const pinHash = draft.pin ? await hashPin(id, draft.pin) : existing!.pinHash;
      const pinLength = draft.pin ? draft.pin.length : existing?.pinLength;
      const next: StaffUser = { id, name, role: draft.role, classes: draft.role === 'teacher' ? draft.classes : [], pinHash, ...(pinLength ? { pinLength } : {}) };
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
    async (id: string): Promise<string | null> => {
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

  const setupSchool = useCallback(async (): Promise<string | null> => null, []);
  return { mode: 'local', ready, users, user, login, logout, saveStaff, removeStaff, renameClassForStaff, needsSetup: false, setupSchool, expired: false };
}

export interface Auth {
  /** 'server': accounts and data live on the school server; 'local': on this phone only. */
  mode: 'local' | 'server';
  ready: boolean;
  users: StaffUser[];
  user: StaffUser | null;
  login: (id: string, pin: string) => Promise<LoginResult>;
  logout: () => void;
  saveStaff: (draft: StaffDraft) => Promise<string | null>;
  removeStaff: (id: string) => Promise<string | null>;
  renameClassForStaff: (oldLabel: string, newLabel: string | null) => void;
  /** Server mode: no account exists yet; the first headteacher must be created with the setup code. */
  needsSetup: boolean;
  setupSchool: (setupToken: string, name: string, pin: string) => Promise<string | null>;
  /** Server mode: the session ended on the server (expired, PIN reset, account removed). */
  expired: boolean;
}

/** The mode is decided once at start-up (main.tsx), so the same hook runs for the whole session. */
export const useAuth: () => Auth = () => (serverMode() ? useServerAuth() : useLocalAuth());
