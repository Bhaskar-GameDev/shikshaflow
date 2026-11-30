/**
 * Device-level profiles for a shared school phone: pick your name, enter a 4-digit PIN.
 * There is no server, so this keeps colleagues out of each other's registers on one device;
 * it is not account security. PINs are stored as salted SHA-256 hashes, never in plain text.
 */

export type Role = 'teacher' | 'headteacher';

export interface StaffUser {
  id: string;
  name: string;
  role: Role;
  /** Classes a teacher may open. Ignored for headteachers (they see every class). */
  classes: string[];
  pinHash: string;
}

export const USERS_KEY = 'shikshaflow.users.v1';
/** Per-tab session: closing the browser tab logs the user out, which suits a shared phone. */
export const SESSION_KEY = 'shikshaflow.session.v1';
export const MAX_ATTEMPTS = 5;
export const LOCKOUT_MS = 30_000;

export const ROLE_LABEL: Record<Role, string> = { teacher: 'Teacher', headteacher: 'Headteacher' };

export function isValidPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export async function hashPin(userId: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`shikshaflow:${userId}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyPin(user: StaffUser, pin: string): Promise<boolean> {
  return isValidPin(pin) && (await hashPin(user.id, pin)) === user.pinHash;
}

/** Classes this user may see, given the classes that exist on the device. */
export function classesFor(user: StaffUser, allLabels: string[]): string[] {
  return user.role === 'headteacher' ? allLabels : allLabels.filter((l) => user.classes.includes(l));
}

export function loadUsers(): StaffUser[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(USERS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter(
      (u): u is StaffUser =>
        typeof u === 'object' &&
        u !== null &&
        typeof (u as StaffUser).id === 'string' &&
        typeof (u as StaffUser).name === 'string' &&
        ((u as StaffUser).role === 'teacher' || (u as StaffUser).role === 'headteacher') &&
        Array.isArray((u as StaffUser).classes) &&
        typeof (u as StaffUser).pinHash === 'string',
    );
  } catch {
    return [];
  }
}

export function saveUsers(users: StaffUser[]): void {
  try {
    window.localStorage.setItem(USERS_KEY, JSON.stringify(users));
  } catch {
    /* storage full or blocked */
  }
}

export function loadSessionUserId(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function saveSessionUserId(id: string | null): void {
  try {
    if (id) window.sessionStorage.setItem(SESSION_KEY, id);
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/** The demo staff room. PINs are shown on the login screen so judges can try every role. */
export const DEMO_STAFF: { id: string; name: string; role: Role; classes: string[]; pin: string }[] = [
  { id: 'u-lakshmi', name: "Lakshmi Ma'am", role: 'teacher', classes: ['6A', '3B'], pin: '1111' },
  { id: 'u-ramesh', name: 'Ramesh Sir', role: 'teacher', classes: ['3B'], pin: '2222' },
  { id: 'u-rao', name: 'Rao Sir', role: 'headteacher', classes: [], pin: '9999' },
];

export async function demoUsers(): Promise<StaffUser[]> {
  return Promise.all(DEMO_STAFF.map(async ({ pin, ...u }) => ({ ...u, pinHash: await hashPin(u.id, pin) })));
}
