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

/** Asks /api/health whether a school server is here. Gives up quickly so a static host is never slowed down. */
export async function detectServer(timeoutMs = 2500): Promise<ServerInfo | null> {
  if (typeof window === 'undefined' || !/^https?:$/.test(window.location.protocol)) return null;
  try {
    const res = await fetch('/api/health', { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
    // A static host answers with the app's own index.html: only a JSON reply from our server counts.
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return null;
    const body = (await res.json()) as Partial<ServerInfo> & { server?: boolean };
    if (body.server !== true || !body.configured || !body.reachable) return null;
    info = {
      configured: true,
      reachable: true,
      needsSetup: !!body.needsSetup,
      setupAllowed: !!body.setupAllowed,
      demo: !!body.demo,
      ai: { gemini: !!body.ai?.gemini, groq: !!body.ai?.groq, sarvam: !!body.ai?.sarvam },
    };
    return info;
  } catch {
    return null;
  }
}

export function loadServerSession(): ServerSession | null {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? 'null') as ServerSession | null;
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
  return loadServerSession()?.token ?? null;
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
