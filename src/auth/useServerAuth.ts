import { useCallback, useEffect, useState } from 'react';
import { logEvent } from '../lib/audit';
import {
  ApiError,
  api,
  cacheStaffList,
  cachedStaffList,
  checkOfflineLogin,
  forgetOfflineLogin,
  loadServerSession,
  onSessionExpired,
  rememberOfflineLogin,
  saveServerSession,
  serverInfo,
  sessionToken,
  type ServerUser,
} from '../lib/schoolServer';
import { startSync, stopSync } from '../lib/serverSync';
import { PIN_RULE, ROLE_LABEL, isValidPin, rememberPinLength, type StaffUser } from './users';
import type { LoginResult, StaffDraft } from './useAuth';

/**
 * Staff accounts on the school server. The server checks the PIN, counts failures and locks the
 * account (so reloading the page or using another phone does not reset the count), and every later
 * request carries a signed session that the server checks again (SF-13, SF-15).
 */

const asStaff = (u: ServerUser): StaffUser => ({ ...u, pinHash: '' });

export function useServerAuth() {
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<StaffUser | null>(() => {
    const s = loadServerSession();
    return s ? asStaff(s.user) : null;
  });
  const [needsSetup, setNeedsSetup] = useState(!!serverInfo()?.needsSetup);
  const [expired, setExpired] = useState(false);

  const refreshUsers = useCallback(async (asHead: boolean): Promise<void> => {
    try {
      if (asHead) {
        const { staff } = await api<{ staff: ServerUser[] }>('staff');
        setUsers(staff.map(asStaff));
      } else {
        const { staff } = await api<{ staff: ServerUser[] }>('auth/staff', { auth: false });
        setUsers(staff.map((s) => asStaff({ ...s, classes: s.classes ?? [] })));
        setNeedsSetup(staff.length === 0);
        cacheStaffList(staff);
      }
    } catch {
      // Offline: the names from the last visit, so someone who logged in here before can log in.
      if (!asHead) setUsers(cachedStaffList().map((s) => asStaff({ ...s, classes: s.classes ?? [] })));
    } finally {
      setReady(true);
    }
  }, []);

  // Before login: the names on the login screen. After: the full list for the headteacher.
  useEffect(() => {
    void refreshUsers(user?.role === 'headteacher');
  }, [user?.id, user?.role, refreshUsers]);

  // Confirm a stored session is still valid (PIN reset, removal, role change) and start syncing.
  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    if (sessionToken()) void api<{ user: ServerUser }>('auth/me')
      .then(({ user: fresh }) => {
        if (cancelled) return;
        const s = loadServerSession();
        if (s) saveServerSession({ ...s, user: fresh });
        if (fresh.role !== user.role || fresh.classes.join('|') !== user.classes.join('|') || fresh.name !== user.name) setUser(asStaff(fresh));
      })
      .catch(() => undefined);
    startSync(user.role);
    return () => {
      cancelled = true;
      stopSync();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.role]);

  useEffect(
    () =>
      onSessionExpired(() => {
        setUser(null);
        setExpired(true);
      }),
    [],
  );

  const login = useCallback(async (id: string, pin: string): Promise<LoginResult | { ok: false; reason: 'offline'; message: string; attemptsLeft: number; lockedForMs: number }> => {
    try {
      const res = await api<{ token: string; expiresAt: number; user: ServerUser }>('auth/login', { method: 'POST', body: { id, pin }, auth: false });
      saveServerSession({ token: res.token, expiresAt: res.expiresAt, user: res.user });
      void rememberOfflineLogin(res.user, pin);
      rememberPinLength(res.user.id, pin.length);
      setExpired(false);
      setUser(asStaff(res.user));
      return { ok: true };
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        // No connection: check the PIN on the phone (only for someone who logged in here online recently).
        const off = await checkOfflineLogin(id, pin);
        if (off.ok) {
          saveServerSession({ token: '', expiresAt: Date.now() + 12 * 60 * 60_000, user: off.user });
          logEvent('login', `${off.user.name} logged in without a connection (checked on this phone)`, { actor: { name: off.user.name, role: ROLE_LABEL[off.user.role] } });
          setExpired(false);
          setUser(asStaff(off.user));
          return { ok: true };
        }
        if (off.reason === 'wrong' || off.reason === 'locked') return { ok: false, reason: off.reason, attemptsLeft: off.attemptsLeft, lockedForMs: off.lockedForMs };
        return {
          ok: false,
          reason: 'offline',
          message: 'No connection to the school server, and this person has not logged in on this phone in the last 14 days.',
          attemptsLeft: 0,
          lockedForMs: 0,
        };
      }
      if (e instanceof ApiError && e.status === 423) {
        const until = typeof e.body.lockedUntil === 'number' ? e.body.lockedUntil : Date.now() + 15 * 60_000;
        return { ok: false, reason: 'locked', attemptsLeft: 0, lockedForMs: Math.max(0, until - Date.now()) };
      }
      if (e instanceof ApiError && e.status === 401) {
        return { ok: false, reason: 'wrong', attemptsLeft: typeof e.body.attemptsLeft === 'number' ? e.body.attemptsLeft : 0, lockedForMs: 0 };
      }
      return { ok: false, reason: 'offline', message: e instanceof Error ? e.message : 'No connection to the school server.', attemptsLeft: 0, lockedForMs: 0 };
    }
  }, []);

  const logout = useCallback(() => {
    if (user) logEvent('logout', `${user.name} logged out`, { actor: { name: user.name, role: ROLE_LABEL[user.role] } });
    stopSync();
    saveServerSession(null);
    setUser(null);
  }, [user]);

  const saveStaff = useCallback(
    async (draft: StaffDraft): Promise<string | null> => {
      if (draft.role === 'teacher' && draft.classes.length === 0) return 'Assign at least one class.';
      if (!draft.id && !isValidPin(draft.pin)) return `Set a PIN. ${PIN_RULE}`;
      if (draft.pin && !isValidPin(draft.pin)) return PIN_RULE;
      try {
        await api(`staff/${encodeURIComponent(draft.id ?? 'new')}`, {
          method: 'PUT',
          body: { name: draft.name.trim(), role: draft.role, classes: draft.classes, ...(draft.pin ? { pin: draft.pin } : {}) },
        });
        if (draft.id && draft.pin) {
          forgetOfflineLogin(draft.id);
          rememberPinLength(draft.id, draft.pin.length);
        }
        await refreshUsers(true);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : 'Could not save.';
      }
    },
    [refreshUsers],
  );

  const removeStaff = useCallback(
    async (id: string): Promise<string | null> => {
      try {
        await api(`staff/${encodeURIComponent(id)}`, { method: 'DELETE' });
        forgetOfflineLogin(id);
        await refreshUsers(true);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : 'Could not remove.';
      }
    },
    [refreshUsers],
  );

  /** The server moves teachers' class assignments itself when a class is renamed or deleted. */
  const renameClassForStaff = useCallback((_oldLabel: string, _newLabel: string | null) => {
    if (user?.role === 'headteacher') setTimeout(() => void refreshUsers(true), 3000);
  }, [user?.role, refreshUsers]);

  const setupSchool = useCallback(async (setupToken: string, name: string, pin: string): Promise<string | null> => {
    try {
      const res = await api<{ token: string; expiresAt: number; user: ServerUser }>('setup', { method: 'POST', body: { setupToken, name, pin }, auth: false });
      saveServerSession({ token: res.token, expiresAt: res.expiresAt, user: res.user });
      setNeedsSetup(false);
      setUser(asStaff(res.user));
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'Could not set up the school.';
    }
  }, []);

  return { mode: 'server' as const, ready, users, user, login, logout, saveStaff, removeStaff, renameClassForStaff, needsSetup, setupSchool, expired };
}
