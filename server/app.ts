import { DEMO_CLASSES, buildDemoRegister } from '../src/data/demoClasses.js';
import { randomUUID } from 'node:crypto';
import { LOCK_MS, MAX_FAILED, checkServerPin, hashServerPin, isValidServerPin, issueToken, mayOpenClass, newStaffId, readToken, toPublic } from './auth.js';
import { clampAudit, verifyChain } from './chain.js';
import type { AttendanceHistory, AuditInput, Role, StaffRow, Store } from './types.js';

/**
 * The school server's HTTP API, written against the web-standard Request/Response so the same code
 * runs as a Vercel function (api/router.ts), inside the Vite dev server, and in the tests.
 *
 * Every route that reads or changes school data checks the signed session and the caller's role
 * and classes on the server (SF-15): the browser's own checks are only for showing the right
 * buttons.
 */

export interface ServerEnv {
  SESSION_SECRET?: string;
  SETUP_TOKEN?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  SARVAM_API_KEY?: string;
  /** "1": create the demo staff room (demo PINs) when the database has no staff. Never for a real school. */
  SHIKSHAFLOW_DEMO_SEED?: string;
}

export interface AppDeps {
  store: Store | null;
  env: ServerEnv;
  fetch?: typeof fetch;
  now?: () => number;
}

export type Handler = (req: Request) => Promise<Response>;

const DEMO_STAFF: { id: string; name: string; role: Role; classes: string[]; pin: string }[] = [
  { id: 'u-lakshmi', name: "Lakshmi Ma'am", role: 'teacher', classes: ['6A', '3B'], pin: '1111' },
  { id: 'u-ramesh', name: 'Ramesh Sir', role: 'teacher', classes: ['3B'], pin: '2222' },
  { id: 'u-rao', name: 'Rao Sir', role: 'headteacher', classes: [], pin: '9999' },
];

const MAX_JSON_BYTES = 4 * 1024 * 1024;
// Vercel functions accept request bodies up to about 4.5 MB (about two minutes of 16 kHz WAV).
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const LABEL_RE = /^[A-Za-z0-9 _-]{1,20}$/;
const NAME_RE = /^[\p{L}\p{M} .'’-]{2,40}$/u;
const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{1,60}$/;

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

async function readJsonBody<T>(req: Request): Promise<T> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > MAX_JSON_BYTES) throw new HttpError(413, 'Request is too large.');
  const text = await req.text();
  if (text.length > MAX_JSON_BYTES) throw new HttpError(413, 'Request is too large.');
  try {
    return JSON.parse(text || 'null') as T;
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON.');
  }
}

function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'local';
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function looksLikeWorkbook(v: unknown): boolean {
  return (
    isRecord(v) &&
    typeof v.fileName === 'string' &&
    Array.isArray(v.sheets) &&
    v.sheets.length > 0 &&
    v.sheets.length <= 30 &&
    v.sheets.every((s) => isRecord(s) && typeof s.name === 'string' && Array.isArray(s.columns) && Array.isArray(s.rows))
  );
}

function cleanHistory(v: unknown): AttendanceHistory {
  const out: AttendanceHistory = {};
  if (!isRecord(v)) return out;
  for (const [date, day] of Object.entries(v)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRecord(day)) continue;
    const d: AttendanceHistory[string] = {};
    for (const [name, st] of Object.entries(day)) if (st === 'Present' || st === 'Absent' || st === '') d[name] = st;
    out[date] = d;
  }
  return out;
}

/** Reading checks ride inside the class register; only well-formed ones are stored, newest 5,000. */
function cleanReading(v: unknown): unknown[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((c) => isRecord(c) && typeof c.id === 'string' && typeof c.student === 'string' && typeof c.at === 'string' && typeof c.wpm === 'number' && typeof c.accuracy === 'number')
    .slice(-5000);
}

export function createApp({ store, env, fetch: doFetch = fetch, now = Date.now }: AppDeps): Handler {
  const secret = env.SESSION_SECRET ?? '';
  const configured = !!store && secret.length >= 32;
  let initDone: Promise<void> | null = null;

  async function ready(): Promise<Store> {
    if (!store || !configured) throw new HttpError(503, 'The school server is not set up (DATABASE_URL and SESSION_SECRET).');
    initDone ??= (async () => {
      await store.init();
      if (env.SHIKSHAFLOW_DEMO_SEED === '1') {
        const existing = new Set((await store.listClasses()).map((c) => c.label));
        for (const { label, names } of DEMO_CLASSES) {
          if (existing.has(label)) continue;
          const { workbook, history, reading } = buildDemoRegister(label, names);
          await store.putClass(label, { workbook: { ...workbook, reading }, fileName: workbook.fileName, history }, 0, 'Demo');
        }
      }
      if (env.SHIKSHAFLOW_DEMO_SEED === '1' && (await store.listStaff()).length === 0) {
        for (const { pin, ...s } of DEMO_STAFF) {
          await store.saveStaff({ ...s, pinHash: await hashServerPin(pin, secret), failedCount: 0, lockedUntil: 0, tokenVersion: 1 });
        }
      }
    })().catch((e) => {
      initDone = null;
      throw e;
    });
    await initDone;
    return store;
  }

  /** The server's own record of what happened (login, saves, refusals). */
  async function log(s: Store, who: { name: string; role: string }, action: string, summary: string, classLabel = '', details: unknown[] = []): Promise<void> {
    try {
      await s.appendAudit([{ id: `srv-${randomUUID()}`, at: new Date(now()).toISOString(), action, summary, classLabel, details }], who, 'server');
    } catch {
      /* logging must never break the request */
    }
  }

  async function requireUser(req: Request, s: Store): Promise<StaffRow> {
    const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '');
    const claims = m ? readToken(m[1], secret, now()) : null;
    if (!claims) throw new HttpError(401, 'Please log in again.');
    const staff = await s.getStaff(claims.sub);
    if (!staff || staff.tokenVersion !== claims.v) throw new HttpError(401, 'Your session has ended. Please log in again.');
    return staff;
  }

  async function deny(s: Store, user: StaffRow, what: string, classLabel = ''): Promise<never> {
    await log(s, user, 'access_denied', `Server refused: ${what}`, classLabel);
    throw new HttpError(403, `You do not have access to ${what}.`);
  }

  async function limit(s: Store, key: string, windowMs: number, max: number, message: string): Promise<void> {
    if (!(await s.rateHit(key, windowMs, max, now()))) throw new HttpError(429, message);
  }

  // ── routes ──

  async function health(): Promise<Response> {
    let needsSetup = false;
    let reachable = configured;
    if (configured) {
      try {
        needsSetup = (await (await ready()).listStaff()).length === 0;
      } catch {
        reachable = false;
      }
    }
    return json(200, {
      server: true,
      configured,
      reachable,
      needsSetup,
      setupAllowed: !!env.SETUP_TOKEN,
      demo: env.SHIKSHAFLOW_DEMO_SEED === '1',
      ai: { gemini: !!env.GEMINI_API_KEY, groq: !!env.GROQ_API_KEY, sarvam: !!env.SARVAM_API_KEY },
    });
  }

  async function staffList(s: Store): Promise<Response> {
    const staff = await s.listStaff();
    return json(200, { staff: staff.map((x) => ({ id: x.id, name: x.name, role: x.role })) });
  }

  async function login(req: Request, s: Store): Promise<Response> {
    const body = await readJsonBody<{ id?: unknown; pin?: unknown }>(req);
    await limit(s, `login-ip:${clientIp(req)}`, 15 * 60_000, 30, 'Too many login attempts from this network. Wait 15 minutes.');
    const id = typeof body?.id === 'string' ? body.id : '';
    const pin = typeof body?.pin === 'string' ? body.pin : '';
    const staff = id ? await s.getStaff(id) : null;
    const t = now();
    if (staff && staff.lockedUntil > t) {
      throw new HttpError(423, 'Too many wrong PINs. This account is locked for a while.', { lockedUntil: staff.lockedUntil });
    }
    const ok = await checkServerPin(pin, staff?.pinHash ?? '', secret);
    if (!staff) throw new HttpError(401, 'Wrong name or PIN.');
    if (!ok || !isValidServerPin(pin)) {
      const failed = staff.failedCount + 1;
      const locked = failed >= MAX_FAILED;
      await s.saveStaff({ ...staff, failedCount: locked ? 0 : failed, lockedUntil: locked ? t + LOCK_MS : 0 });
      await log(s, staff, locked ? 'lockout' : 'login_failed', locked ? `${staff.name} locked out after ${MAX_FAILED} wrong PINs` : `Wrong PIN for ${staff.name}`);
      if (locked) throw new HttpError(423, 'Too many wrong PINs. This account is locked for 15 minutes.', { lockedUntil: t + LOCK_MS });
      throw new HttpError(401, 'Wrong name or PIN.', { attemptsLeft: MAX_FAILED - failed });
    }
    if (staff.failedCount || staff.lockedUntil) await s.saveStaff({ ...staff, failedCount: 0, lockedUntil: 0 });
    await log(s, staff, 'login', `${staff.name} logged in`);
    const { token, expiresAt } = issueToken(staff, secret, t);
    return json(200, { token, expiresAt, user: toPublic(staff) });
  }

  async function setup(req: Request, s: Store): Promise<Response> {
    if (!env.SETUP_TOKEN) throw new HttpError(403, 'Setting up the first account needs SETUP_TOKEN on the server.');
    await limit(s, `setup-ip:${clientIp(req)}`, 15 * 60_000, 10, 'Too many attempts. Wait 15 minutes.');
    const body = await readJsonBody<{ setupToken?: unknown; name?: unknown; pin?: unknown }>(req);
    if (typeof body?.setupToken !== 'string' || body.setupToken !== env.SETUP_TOKEN) throw new HttpError(403, 'The setup code is wrong.');
    if ((await s.listStaff()).length > 0) throw new HttpError(409, 'This school already has accounts. Ask the headteacher to log in.');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!NAME_RE.test(name)) throw new HttpError(400, 'Enter the headteacher’s name (2–40 letters).');
    if (!isValidServerPin(body.pin)) throw new HttpError(400, 'The PIN must be 4 to 8 digits.');
    const staff: StaffRow = { id: newStaffId(), name, role: 'headteacher', classes: [], pinHash: await hashServerPin(body.pin, secret), failedCount: 0, lockedUntil: 0, tokenVersion: 1 };
    await s.saveStaff(staff);
    await log(s, staff, 'staff_change', `School set up; headteacher account created for ${name}`);
    const { token, expiresAt } = issueToken(staff, secret, now());
    return json(201, { token, expiresAt, user: toPublic(staff) });
  }

  async function staffSave(req: Request, s: Store, user: StaffRow, id: string): Promise<Response> {
    if (user.role !== 'headteacher') await deny(s, user, 'staff accounts');
    const body = await readJsonBody<{ name?: unknown; role?: unknown; classes?: unknown; pin?: unknown }>(req);
    const all = await s.listStaff();
    const existing = all.find((x) => x.id === id) ?? null;
    const name = typeof body?.name === 'string' ? body.name.trim() : existing?.name ?? '';
    const role: Role = body?.role === 'headteacher' || body?.role === 'teacher' ? body.role : existing?.role ?? 'teacher';
    const classes = Array.isArray(body?.classes) ? [...new Set(body.classes.filter((c): c is string => typeof c === 'string' && LABEL_RE.test(c)))] : existing?.classes ?? [];
    if (!NAME_RE.test(name)) throw new HttpError(400, 'Enter a name of 2–40 letters.');
    if (all.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `${name} already has an account.`);
    if (!existing && !isValidServerPin(body?.pin)) throw new HttpError(400, 'A new account needs a PIN of 4 to 8 digits.');
    if (body?.pin !== undefined && body.pin !== '' && !isValidServerPin(body.pin)) throw new HttpError(400, 'The PIN must be 4 to 8 digits.');
    if (existing?.role === 'headteacher' && role !== 'headteacher' && all.filter((x) => x.role === 'headteacher').length === 1) {
      throw new HttpError(409, 'The school needs at least one headteacher.');
    }
    const newPin = isValidServerPin(body?.pin) ? body.pin : null;
    const row: StaffRow = {
      id: existing?.id ?? (id === 'new' ? newStaffId() : id),
      name,
      role,
      classes: role === 'headteacher' ? [] : classes,
      pinHash: newPin ? await hashServerPin(newPin, secret) : existing!.pinHash,
      failedCount: newPin ? 0 : existing?.failedCount ?? 0,
      lockedUntil: newPin ? 0 : existing?.lockedUntil ?? 0,
      // A PIN reset or role change ends that person's open sessions.
      tokenVersion: (existing?.tokenVersion ?? 0) + (existing && (newPin || existing.role !== role) ? 1 : existing ? 0 : 1),
    };
    await s.saveStaff(row);
    await log(s, user, 'staff_change', existing ? `Updated ${name}${newPin ? ' (PIN reset)' : ''}` : `Added ${name} as ${role}`, '', [{ id: row.id, role, classes: row.classes }]);
    return json(existing ? 200 : 201, { user: toPublic(row) });
  }

  async function staffRemove(s: Store, user: StaffRow, id: string): Promise<Response> {
    if (user.role !== 'headteacher') await deny(s, user, 'staff accounts');
    if (id === user.id) throw new HttpError(409, 'You cannot remove your own account.');
    const all = await s.listStaff();
    const target = all.find((x) => x.id === id);
    if (!target) throw new HttpError(404, 'No such account.');
    if (target.role === 'headteacher' && all.filter((x) => x.role === 'headteacher').length === 1) throw new HttpError(409, 'The school needs at least one headteacher.');
    await s.deleteStaff(id);
    await log(s, user, 'staff_change', `Removed ${target.name}`);
    return json(200, { ok: true });
  }

  async function classList(s: Store, user: StaffRow): Promise<Response> {
    const all = await s.listClasses();
    return json(200, { classes: all.filter((c) => mayOpenClass(user, c.label)) });
  }

  async function classGet(s: Store, user: StaffRow, label: string): Promise<Response> {
    if (!mayOpenClass(user, label)) await deny(s, user, `Class ${label}`, label);
    const rec = await s.getClass(label);
    if (!rec) throw new HttpError(404, `Class ${label} is not on the server.`);
    return json(200, { class: rec });
  }

  async function classPut(req: Request, s: Store, user: StaffRow, label: string): Promise<Response> {
    if (!LABEL_RE.test(label)) throw new HttpError(400, 'Class names use letters, numbers, spaces, - or _ (up to 20).');
    if (!mayOpenClass(user, label)) await deny(s, user, `Class ${label}`, label);
    const body = await readJsonBody<{ workbook?: unknown; history?: unknown; baseRev?: unknown }>(req);
    if (!looksLikeWorkbook(body?.workbook)) throw new HttpError(400, 'The register is missing or damaged.');
    const baseRev = typeof body?.baseRev === 'number' && Number.isInteger(body.baseRev) && body.baseRev >= 0 ? body.baseRev : -1;
    if (baseRev < 0) throw new HttpError(400, 'baseRev is required.');
    // Teachers keep their own classes up to date; creating a class is the headteacher's job.
    if (baseRev === 0 && user.role !== 'headteacher' && !(await s.getClass(label))) await deny(s, user, `creating Class ${label}`, label);
    const sent = body!.workbook as Record<string, unknown>;
    const workbook: Record<string, unknown> = { ...sent, classLabel: label, reading: cleanReading(sent.reading) };
    const fileName = String(workbook.fileName).slice(0, 120);
    const res = await s.putClass(label, { workbook, history: cleanHistory(body?.history), fileName }, baseRev, user.name);
    if (res.ok === false) {
      return json(409, { error: `Class ${label} was changed on another device. Your copy was not saved over it.`, current: res.current });
    }
    await log(s, user, baseRev === 0 ? 'class_create' : 'sync_save', baseRev === 0 ? `Class ${label} saved to the school server` : `Class ${label} saved (version ${res.rev})`, label);
    return json(200, { rev: res.rev });
  }

  async function classDelete(s: Store, user: StaffRow, label: string): Promise<Response> {
    if (user.role !== 'headteacher') await deny(s, user, `deleting Class ${label}`, label);
    if (!(await s.deleteClass(label))) throw new HttpError(404, `Class ${label} is not on the server.`);
    for (const st of await s.listStaff()) if (st.classes.includes(label)) await s.saveStaff({ ...st, classes: st.classes.filter((c) => c !== label) });
    await log(s, user, 'class_delete', `Class ${label} deleted from the school server`, label);
    return json(200, { ok: true });
  }

  async function classRename(req: Request, s: Store, user: StaffRow, label: string): Promise<Response> {
    if (user.role !== 'headteacher') await deny(s, user, `renaming Class ${label}`, label);
    const body = await readJsonBody<{ to?: unknown }>(req);
    const to = typeof body?.to === 'string' ? body.to.trim() : '';
    if (!LABEL_RE.test(to)) throw new HttpError(400, 'Class names use letters, numbers, spaces, - or _ (up to 20).');
    const rec = await s.getClass(label);
    if (!rec) throw new HttpError(404, `Class ${label} is not on the server.`);
    if (!(await s.renameClass(label, to, user.name))) throw new HttpError(409, `Class ${to} already exists.`);
    const moved = await s.getClass(to);
    if (moved && isRecord(moved.workbook)) await s.putClass(to, { workbook: { ...moved.workbook, classLabel: to }, history: moved.history, fileName: moved.fileName }, moved.rev, user.name);
    for (const st of await s.listStaff()) if (st.classes.includes(label)) await s.saveStaff({ ...st, classes: st.classes.map((c) => (c === label ? to : c)) });
    await log(s, user, 'class_rename', `Class ${label} renamed to ${to}`, to);
    return json(200, { ok: true });
  }

  async function auditPost(req: Request, s: Store, user: StaffRow): Promise<Response> {
    await limit(s, `audit:${user.id}`, 60_000, 60, 'Too many log uploads; try again in a minute.');
    const body = await readJsonBody<{ events?: unknown }>(req);
    const raw = Array.isArray(body?.events) ? body.events.slice(0, 200) : [];
    const events: AuditInput[] = raw
      .filter((e): e is Record<string, unknown> => isRecord(e) && typeof e.id === 'string' && typeof e.action === 'string' && typeof e.at === 'string')
      .map((e) =>
        clampAudit({
          id: `dev-${String(e.id).slice(0, 64)}`,
          at: String(e.at).slice(0, 40),
          action: String(e.action),
          summary: String(e.summary ?? ''),
          classLabel: String(e.classLabel ?? ''),
          details: Array.isArray(e.details) ? e.details : [],
          claimedActor: typeof e.actor === 'string' ? e.actor.slice(0, 60) : undefined,
        }),
      );
    const stored = await s.appendAudit(events, user, 'device');
    return json(200, { stored, received: events.length });
  }

  async function auditGet(req: Request, s: Store, user: StaffRow): Promise<Response> {
    const n = Math.min(Math.max(Number(new URL(req.url).searchParams.get('limit') ?? 200) || 200, 1), 1000);
    const rows = await s.listAudit(user.role === 'headteacher' ? n : 5000);
    const visible = user.role === 'headteacher' ? rows : rows.filter((r) => r.actor === user.name || (r.classLabel && user.classes.includes(r.classLabel))).slice(0, n);
    return json(200, { events: visible });
  }

  async function auditVerify(s: Store, user: StaffRow): Promise<Response> {
    if (user.role !== 'headteacher') await deny(s, user, 'checking the activity log');
    return json(200, verifyChain(await s.allAudit()));
  }

  /** Forwards an AI or speech request with the server's key. The key never reaches the browser. */
  async function proxy(req: Request, s: Store, user: StaffRow, target: 'gemini' | 'groq-chat' | 'sarvam-stt', model = ''): Promise<Response> {
    await limit(s, `ai-min:${user.id}`, 60_000, 30, 'Too many voice requests in a minute. Wait a moment.');
    await limit(s, `ai-day:${user.id}`, 24 * 60 * 60_000, 1500, 'Today’s voice limit for this account is used up.');
    const len = Number(req.headers.get('content-length') ?? '0');
    if (len > MAX_AUDIO_BYTES) throw new HttpError(413, 'The recording is too long.');
    const body = await req.arrayBuffer();
    if (body.byteLength > MAX_AUDIO_BYTES) throw new HttpError(413, 'The recording is too long.');
    const type = req.headers.get('content-type') ?? 'application/json';
    let url: string;
    const headers: Record<string, string> = { 'content-type': type };
    if (target === 'gemini') {
      if (!env.GEMINI_API_KEY) throw new HttpError(503, 'Gemini is not set up on the school server.');
      if (!MODEL_RE.test(model)) throw new HttpError(400, 'Unknown model.');
      url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      headers['x-goog-api-key'] = env.GEMINI_API_KEY;
    } else if (target === 'groq-chat') {
      if (!env.GROQ_API_KEY) throw new HttpError(503, 'Groq is not set up on the school server.');
      url = 'https://api.groq.com/openai/v1/chat/completions';
      headers.authorization = `Bearer ${env.GROQ_API_KEY}`;
    } else {
      if (!env.SARVAM_API_KEY) throw new HttpError(503, 'Sarvam is not set up on the school server.');
      url = 'https://api.sarvam.ai/speech-to-text';
      headers['api-subscription-key'] = env.SARVAM_API_KEY;
    }
    let upstream: Response;
    try {
      upstream = await doFetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new HttpError(502, 'The AI service did not answer.');
    }
    const out = await upstream.arrayBuffer();
    return new Response(out, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' } });
  }

  async function route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // Vercel's rewrite passes the path as ?path=...; everywhere else it is the real path.
    const raw = url.searchParams.get('path') ?? url.pathname.replace(/^\/api\/?/, '');
    const parts = raw.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    const m = req.method.toUpperCase();
    const [a, b, c] = parts;

    if (a === 'health' && m === 'GET') return health();
    const s = await ready();
    if (a === 'auth' && b === 'staff' && m === 'GET') return staffList(s);
    if (a === 'auth' && b === 'login' && m === 'POST') return login(req, s);
    if (a === 'setup' && m === 'POST') return setup(req, s);

    const user = await requireUser(req, s);
    if (a === 'auth' && b === 'me' && m === 'GET') return json(200, { user: toPublic(user) });
    if (a === 'staff' && !b && m === 'GET') {
      if (user.role !== 'headteacher') await deny(s, user, 'staff accounts');
      return json(200, { staff: (await s.listStaff()).map(toPublic) });
    }
    if (a === 'staff' && b && m === 'PUT') return staffSave(req, s, user, b);
    if (a === 'staff' && b && m === 'DELETE') return staffRemove(s, user, b);
    if (a === 'classes' && !b && m === 'GET') return classList(s, user);
    if (a === 'classes' && b && !c && m === 'GET') return classGet(s, user, b);
    if (a === 'classes' && b && !c && m === 'PUT') return classPut(req, s, user, b);
    if (a === 'classes' && b && !c && m === 'DELETE') return classDelete(s, user, b);
    if (a === 'classes' && b && c === 'rename' && m === 'POST') return classRename(req, s, user, b);
    if (a === 'audit' && !b && m === 'POST') return auditPost(req, s, user);
    if (a === 'audit' && !b && m === 'GET') return auditGet(req, s, user);
    if (a === 'audit' && b === 'verify' && m === 'GET') return auditVerify(s, user);
    if (a === 'proxy' && m === 'POST') {
      if (b === 'gemini' && c) return proxy(req, s, user, 'gemini', c);
      if (b === 'groq' && c === 'chat') return proxy(req, s, user, 'groq-chat');
      if (b === 'sarvam' && c === 'stt') return proxy(req, s, user, 'sarvam-stt');
    }
    throw new HttpError(404, 'Not found.');
  }

  return async (req: Request): Promise<Response> => {
    try {
      return await route(req);
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message, ...e.extra });
      console.error('[shikshaflow-server]', e);
      return json(500, { error: 'The school server had a problem. Try again.' });
    }
  };
}
