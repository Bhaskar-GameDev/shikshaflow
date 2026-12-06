/**
 * Talking to the school server (server/app.ts), when this deployment has one.
 *
 * The app checks /api/health once at start-up. If a configured server answers, the app runs in
 * "school server" mode: staff log in against the server, registers sync to it, the activity log is
 * uploaded, and voice / AI calls go through the server so no API key is ever in the browser.
 * Otherwise (the pen-drive build, a plain static host) everything stays on the phone as before.
 */

export interface ServerInfo {
  configured: boolean;
  reachable: boolean;
  needsSetup: boolean;
  setupAllowed: boolean;
  demo: boolean;
  ai: { gemini: boolean; groq: boolean; sarvam: boolean };
  /** True when the server could not be reached at start-up and the last known details are used. */
  offlineAtStart?: boolean;
}

export interface ServerUser {
  id: string;
  name: string;
  role: 'teacher' | 'headteacher';
  classes: string[];
}

interface ServerSession {
  token: string;
  expiresAt: number;
  user: ServerUser;
}

/** Per tab, like the phone-only session: closing the tab logs out (shared phones). */
const SESSION_KEY = 'shikshaflow.serverSession.v1';
/** The last details the school server gave, so the app stays in school-server mode offline. */
const INFO_KEY = 'shikshaflow.serverInfo.v1';
/** Marks the AI / speech key as "use the school server's key". Never a real key. */
export const SERVER_KEY = '@server';

let info: ServerInfo | null = null;

/** True when the app is running against a configured, reachable school server. */
export function serverMode(): boolean {
  return !!info;
}

export function serverInfo(): ServerInfo | null {
  return info;
}

/** Test hook. */
export function setServerInfoForTests(next: ServerInfo | null): void {
  info = next;
}

let notSetUp = false;
/**
 * True when this site has the school server but nobody has switched it on (no database or session
 * secret in its settings). The app then runs on this phone only; the login screen says so.
 */
export function serverNotSetUp(): boolean {
  return notSetUp;
}

/** A phone that has used the school server before stays in that mode while the server cannot be used. */
function fromCache(): ServerInfo | null {
  try {
    const cached = JSON.parse(window.localStorage.getItem(INFO_KEY) ?? 'null') as ServerInfo | null;
    if (cached?.configured) info = { ...cached, needsSetup: false, offlineAtStart: true };
  } catch {
    /* no cache */
  }
  return info;
}

/** Asks /api/health whether a school server is here. Gives up quickly so a static host is never slowed down. */
export async function detectServer(timeoutMs = 2500): Promise<ServerInfo | null> {
  if (typeof window === 'undefined' || !/^https?:$/.test(window.location.protocol)) return null;
  let res: Response;
  try {
    res = await fetch('/api/health', { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  } catch {
    // No connection. A phone that has used the school server before stays in that mode (its data
    // and accounts are the server's); its changes wait on the phone until the connection returns.
    return fromCache();
  }
  try {
    // A static host answers with the app's own index.html: only a JSON reply from our server counts.
    const forget = (): null => {
      try {
        window.localStorage.removeItem(INFO_KEY);
      } catch {
        /* ignore */
      }
      return null;
    };
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return forget();
    const body = (await res.json()) as Partial<ServerInfo> & { server?: boolean };
    // The server is set up but its database did not answer: the same as no connection. Dropping to
    // phone-only here would show this phone's own profiles and registers instead of the school's.
    if (body.server === true && body.configured && !body.reachable) return fromCache();
    notSetUp = body.server === true && !body.configured;
    if (body.server !== true || !body.configured || !body.reachable) return forget();
    info = {
      configured: true,
      reachable: true,
      needsSetup: !!body.needsSetup,
      setupAllowed: !!body.setupAllowed,
      demo: !!body.demo,
      ai: { gemini: !!body.ai?.gemini, groq: !!body.ai?.groq, sarvam: !!body.ai?.sarvam },
    };
    try {
      window.localStorage.setItem(INFO_KEY, JSON.stringify(info));
    } catch {
      /* ignore */
    }
    return info;
  } catch {
    return null;
  }
}

export function loadServerSession(): ServerSession | null {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? 'null') as ServerSession | null;
    // token '' = logged in offline (checked on this phone only; nothing can be uploaded with it).
    if (!v || typeof v.token !== 'string' || typeof v.expiresAt !== 'number' || v.expiresAt <= Date.now() || !v.user) return null;
    return v;
  } catch {
    return null;
  }
}

export function saveServerSession(s: ServerSession | null): void {
  try {
    if (s) window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export function sessionToken(): string | null {
  return loadServerSession()?.token || null;
}

// ── Offline login ──
// A teacher who logged in online on this phone in the last 14 days can log in again without a
// connection, so the roll call can still be taken. The PIN is checked against a PBKDF2 verifier
// kept on the phone. Such a login gets no server session: changes wait on the phone and are only
// uploaded after the next online login, which the server checks as usual.

const OFFLINE_KEY = 'shikshaflow.offlineLogin.v1';
const STAFF_CACHE_KEY = 'shikshaflow.staffList.v1';
const OFFLINE_DAYS = 14;

interface Verifier {
  user: ServerUser;
  salt: string;
  hash: string;
  until: number;
  failed?: number;
  lockedUntil?: number;
}

const hex = (b: ArrayBuffer | Uint8Array): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function derive(pin: string, saltHex: string): Promise<string> {
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 150_000 }, key, 256));
}

function loadVerifiers(): Record<string, Verifier> {
  try {
    const v = JSON.parse(window.localStorage.getItem(OFFLINE_KEY) ?? '{}') as Record<string, Verifier>;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function saveVerifiers(v: Record<string, Verifier>): void {
  try {
    window.localStorage.setItem(OFFLINE_KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

/** After an online login: remember how to check this PIN offline. */
export async function rememberOfflineLogin(user: ServerUser, pin: string): Promise<void> {
  try {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const all = loadVerifiers();
    all[user.id] = { user, salt, hash: await derive(pin, salt), until: Date.now() + OFFLINE_DAYS * 86_400_000 };
    saveVerifiers(all);
  } catch {
    /* WebCrypto unavailable: no offline login on this phone */
  }
}

export function forgetOfflineLogin(userId: string): void {
  const all = loadVerifiers();
  delete all[userId];
  saveVerifiers(all);
}

export type OfflineCheck = { ok: true; user: ServerUser } | { ok: false; reason: 'unknown' | 'wrong' | 'locked'; attemptsLeft: number; lockedForMs: number };

/** Checks a PIN on the phone. Five wrong PINs lock offline login for 15 minutes. */
export async function checkOfflineLogin(userId: string, pin: string): Promise<OfflineCheck> {
  const all = loadVerifiers();
  const v = all[userId];
  const now = Date.now();
  if (!v || v.until < now) return { ok: false, reason: 'unknown', attemptsLeft: 0, lockedForMs: 0 };
  if ((v.lockedUntil ?? 0) > now) return { ok: false, reason: 'locked', attemptsLeft: 0, lockedForMs: v.lockedUntil! - now };
  if ((await derive(pin, v.salt)) === v.hash) {
    all[userId] = { ...v, failed: 0, lockedUntil: 0 };
    saveVerifiers(all);
    return { ok: true, user: v.user };
  }
  const failed = (v.failed ?? 0) + 1;
  const locked = failed >= 5;
  all[userId] = { ...v, failed: locked ? 0 : failed, lockedUntil: locked ? now + 15 * 60_000 : 0 };
  saveVerifiers(all);
  return locked ? { ok: false, reason: 'locked', attemptsLeft: 0, lockedForMs: 15 * 60_000 } : { ok: false, reason: 'wrong', attemptsLeft: 5 - failed, lockedForMs: 0 };
}

/** Names for the login screen when the server cannot be reached. */
export function cacheStaffList(staff: ServerUser[]): void {
  try {
    window.localStorage.setItem(STAFF_CACHE_KEY, JSON.stringify(staff));
  } catch {
    /* ignore */
  }
}

export function cachedStaffList(): ServerUser[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(STAFF_CACHE_KEY) ?? '[]') as ServerUser[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

const expiredListeners = new Set<() => void>();
/** Called when the server says the session is no longer valid (expired, PIN reset, removed). */
export function onSessionExpired(cb: () => void): () => void {
  expiredListeners.add(cb);
  return () => expiredListeners.delete(cb);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Calls the school server. Network failures throw ApiError with status 0. */
export async function api<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (init.auth !== false) {
    const t = sessionToken();
    if (t) headers.authorization = `Bearer ${t}`;
  }
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  } catch {
    throw new ApiError(0, 'No connection to the school server.');
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    /* empty */
  }
  if (!res.ok) {
    if (res.status === 401 && init.auth !== false && sessionToken()) {
      saveServerSession(null);
      expiredListeners.forEach((l) => l());
    }
    throw new ApiError(res.status, typeof body.error === 'string' ? body.error : `School server error ${res.status}`, body);
  }
  return body as T;
}

/**
 * Where an AI / speech request goes, and with which header. With the server key, the request goes
 * to the server's proxy with the staff session; with a key typed into Settings, straight to the
 * provider as before.
 */
export function aiRoute(
  provider: 'gemini' | 'groq-chat' | 'groq-stt' | 'sarvam-stt',
  key: string,
  direct: { url: string; headers: Record<string, string> },
  model = '',
): { url: string; headers: Record<string, string> } {
  if (key !== SERVER_KEY) return direct;
  const path =
    provider === 'gemini' ? `gemini/${encodeURIComponent(model)}` : provider === 'groq-chat' ? 'groq/chat' : provider === 'groq-stt' ? 'groq/stt' : 'sarvam/stt';
  const t = sessionToken();
  return { url: `/api/proxy/${path}`, headers: t ? { authorization: `Bearer ${t}` } : {} };
}
