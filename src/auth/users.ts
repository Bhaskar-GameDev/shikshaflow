/**
 * Device-level profiles for a shared school phone: pick your name, enter your PIN (4 or 6 digits).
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
  /** How many digits the PIN has (profiles saved before 6-digit PINs have none: they are 4). */
  pinLength?: number;
}

export const USERS_KEY = 'shikshaflow.users.v1';
/** Per-tab session: closing the browser tab logs the user out, which suits a shared phone. */
export const SESSION_KEY = 'shikshaflow.session.v1';
export const MAX_ATTEMPTS = 5;
export const LOCKOUT_MS = 30_000;
export const MAX_LOCKOUT_MS = 15 * 60_000;
/** Wrong-PIN counts for phone-only logins. Kept on the phone so that reloading the page does not give five fresh tries. */
export const PIN_FAILURES_KEY = 'shikshaflow.pinFailures.v1';

export interface PinFailure {
  /** Wrong PINs since the last lock or success. */
  count: number;
  /** Locked until this time (ms); 0 when not locked. */
  until: number;
  /** Locks in a row with no successful login between them; each one doubles the wait. */
  locks: number;
}

export type PinFailures = Record<string, PinFailure>;

export function loadPinFailures(): PinFailures {
  try {
    const v = JSON.parse(window.localStorage.getItem(PIN_FAILURES_KEY) ?? '{}') as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
    const out: PinFailures = {};
    for (const [id, f] of Object.entries(v as Record<string, Partial<PinFailure> | null>)) {
      if (f && typeof f.count === 'number' && typeof f.until === 'number' && typeof f.locks === 'number') out[id] = { count: f.count, until: f.until, locks: f.locks };
    }
    return out;
  } catch {
    return {};
  }
}

export function savePinFailures(all: PinFailures): void {
  try {
    window.localStorage.setItem(PIN_FAILURES_KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the counts then last only until reload */
  }
}

/**
 * The record after one more wrong PIN. The fifth wrong PIN locks the profile: 30 s the first time,
 * then twice as long each time (1, 2, 4, 8 min) up to 15 minutes, until a correct PIN resets it.
 * A phone clock set backwards cannot shorten a lock by more than the lock's own length.
 */
export function afterWrongPin(prev: PinFailure | undefined, now: number): PinFailure {
  const f = prev ?? { count: 0, until: 0, locks: 0 };
  const count = f.count + 1;
  if (count < MAX_ATTEMPTS) return { count, until: 0, locks: f.locks };
  return { count: 0, until: now + Math.min(LOCKOUT_MS * 2 ** f.locks, MAX_LOCKOUT_MS), locks: f.locks + 1 };
}

/** Milliseconds this profile is still locked for (0 = not locked). */
export function lockedForMs(f: PinFailure | undefined, now: number): number {
  if (!f || f.until <= now) return 0;
  return Math.min(f.until - now, MAX_LOCKOUT_MS);
}

export const ROLE_LABEL: Record<Role, string> = { teacher: 'Teacher', headteacher: 'Headteacher' };

/**
 * A PIN is 4 or 6 digits, like a UPI PIN. Six is what to choose on a phone that is shared or could
 * be lost: a 4-digit PIN has 10,000 values, a 6-digit one a million.
 */
export function isValidPin(pin: string): boolean {
  return /^(\d{4}|\d{6})$/.test(pin);
}
export const PIN_MAX = 6;
export const PIN_RULE = 'A PIN is 6 digits (4 also works, but 6 is much harder to guess).';

/**
 * PIN lengths this phone has seen work, by profile. The keypad uses it to check the PIN as soon as
 * the last digit is in; for a profile it does not know yet, the teacher taps OK.
 */
export const PIN_LENGTH_KEY = 'shikshaflow.pinLength.v1';

export function rememberedPinLength(id: string): number | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(PIN_LENGTH_KEY) ?? '{}') as Record<string, unknown> | null;
    const n = v?.[id];
    return n === 4 || n === 6 ? n : null;
  } catch {
    return null;
  }
}

export function rememberPinLength(id: string, length: number | null): void {
  try {
    const v = (JSON.parse(window.localStorage.getItem(PIN_LENGTH_KEY) ?? '{}') ?? {}) as Record<string, unknown>;
    if (length === null) delete v[id];
    else v[id] = length;
    window.localStorage.setItem(PIN_LENGTH_KEY, JSON.stringify(v));
  } catch {
    /* storage full or blocked: the teacher taps OK */
  }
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
