import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type Handler } from './app';
import { issueToken, readToken } from './auth';
import { verifyChain } from './chain';
import { createMemoryStore } from './store/memory';
import { createPostgresStore } from './store/postgres';
import type { Store } from './types';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const workbook = (label: string, names: string[], status: string[] = []) => ({
  fileName: `${label}.xlsx`,
  classLabel: label,
  sheets: [
    {
      name: 'Attendance',
      columns: ['Roll_No', 'Student_Name', 'Status'],
      rows: names.map((n, i) => ({ Roll_No: i + 1, Student_Name: n, Status: status[i] ?? '' })),
    },
  ],
});

interface Ctx {
  app: Handler;
  store: Store;
  upstream: { url: string; headers: Record<string, string> }[];
}

async function call(ctx: Ctx, method: string, path: string, body?: unknown, token?: string, ip = '10.0.0.1') {
  const res = await ctx.app(
    new Request(`http://school.test/api/${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { text };
  }
  return { status: res.status, data };
}

async function loginAs(ctx: Ctx, id: string, pin: string): Promise<string> {
  const r = await call(ctx, 'POST', 'auth/login', { id, pin });
  expect(r.status, JSON.stringify(r.data)).toBe(200);
  return r.data.token as string;
}

function suite(name: string, makeStore: () => Promise<Store>) {
  describe(`school server (${name})`, () => {
    let ctx: Ctx;
    let clock = 1_800_000_000_000;

    beforeEach(async () => {
      const store = await makeStore();
      const upstream: Ctx['upstream'] = [];
      const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
        upstream.push({ url: String(url), headers: init?.headers as Record<string, string> });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch;
      const app = createApp({
        store,
        env: { SESSION_SECRET: SECRET, SETUP_TOKEN: 'setup-123', SHIKSHAFLOW_DEMO_SEED: '1', GROQ_API_KEY: 'gsk_server_side', GEMINI_API_KEY: 'gem_server_side' },
        fetch: fakeFetch,
        now: () => clock,
      });
      ctx = { app, store, upstream };
    });

    it('restores a missing demo class on restart and keeps edits to the other class', async () => {
      await call(ctx, 'GET', 'health');
      const original = await ctx.store.getClass('3B');
      expect(original).toBeTruthy();
      await ctx.store.deleteClass('3B');
      const edit = workbook('6A', ['Edited student']);
      await ctx.store.putClass('6A', { workbook: edit, history: {}, fileName: edit.fileName }, 1, 'Teacher');
      ctx.app = createApp({ store: ctx.store, env: { SESSION_SECRET: SECRET, SHIKSHAFLOW_DEMO_SEED: '1' } });
      await call(ctx, 'GET', 'health');
      expect(await ctx.store.getClass('6A')).toMatchObject({ workbook: edit, rev: 2 });
      expect(await ctx.store.getClass('3B')).toMatchObject({ workbook: original!.workbook, history: original!.history });
    });

    it('reports health without a session and never exposes keys', async () => {
      const r = await call(ctx, 'GET', 'health');
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ configured: true, reachable: true, needsSetup: false, ai: { gemini: true, groq: true, sarvam: false } });
      expect(JSON.stringify(r.data)).not.toContain('gsk_server_side');
    });

    it('logs in with the right PIN, refuses a wrong one, and locks on the server after 5 tries', async () => {
      expect((await call(ctx, 'POST', 'auth/login', { id: 'u-ramesh', pin: '0000' })).status).toBe(401);
      for (let i = 0; i < 3; i++) await call(ctx, 'POST', 'auth/login', { id: 'u-ramesh', pin: '0000' });
      const fifth = await call(ctx, 'POST', 'auth/login', { id: 'u-ramesh', pin: '0000' });
      expect(fifth.status).toBe(423);
      // Even the right PIN is refused while locked, from any device.
      expect((await call(ctx, 'POST', 'auth/login', { id: 'u-ramesh', pin: '2222' }, undefined, '10.9.9.9')).status).toBe(423);
      clock += 16 * 60_000;
      const ok = await call(ctx, 'POST', 'auth/login', { id: 'u-ramesh', pin: '2222' });
      expect(ok.status).toBe(200);
      expect(ok.data.user).toEqual({ id: 'u-ramesh', name: 'Ramesh Sir', role: 'teacher', classes: ['3B'] });
      const log = (await ctx.store.allAudit()).map((r) => r.action);
      expect(log).toContain('lockout');
      expect(log).toContain('login');
    });

    it('limits login attempts per network address', async () => {
      let last = 0;
      for (let i = 0; i < 31; i++) last = (await call(ctx, 'POST', 'auth/login', { id: `nobody-${i}`, pin: '1234' }, undefined, '10.7.7.7')).status;
      expect(last).toBe(429);
    });

    it('rejects missing, forged and expired tokens', async () => {
      expect((await call(ctx, 'GET', 'classes')).status).toBe(401);
      const forged = issueToken({ id: 'u-rao', tokenVersion: 1 }, 'some-other-secret-'.padEnd(40, 'y'), clock).token;
      expect((await call(ctx, 'GET', 'classes', undefined, forged)).status).toBe(401);
      const token = await loginAs(ctx, 'u-rao', '9999');
      expect(readToken(token, SECRET, clock)).not.toBeNull();
      clock += 13 * 60 * 60_000;
      expect((await call(ctx, 'GET', 'classes', undefined, token)).status).toBe(401);
    });

    it('scopes classes to the teacher and refuses (and logs) other classes', async () => {
      const ramesh = await loginAs(ctx, 'u-ramesh', '2222');
      const seeded = await ctx.store.getClass('3B');
      expect(seeded?.workbook).toMatchObject({ sheets: expect.arrayContaining([
        expect.objectContaining({ name: 'Attendance', rows: expect.arrayContaining([expect.objectContaining({ Student_ID: 'DEMO-3B-01' })]) }),
      ]) });
      const list = await call(ctx, 'GET', 'classes', undefined, ramesh);
      expect((list.data.classes as { label: string }[]).map((c) => c.label)).toEqual(['3B']);
      expect((await call(ctx, 'GET', 'classes/6A', undefined, ramesh)).status).toBe(403);
      expect((await call(ctx, 'PUT', 'classes/6A', { workbook: workbook('6A', ['X']), history: {}, baseRev: 1 }, ramesh)).status).toBe(403);
      // Teachers cannot create classes, delete them or manage staff.
      expect((await call(ctx, 'PUT', 'classes/3C', { workbook: workbook('3C', ['X']), history: {}, baseRev: 0 }, ramesh)).status).toBe(403);
      expect((await call(ctx, 'DELETE', 'classes/3B', undefined, ramesh)).status).toBe(403);
      expect((await call(ctx, 'PUT', 'staff/u-ramesh', { role: 'headteacher' }, ramesh)).status).toBe(403);
      const denied = (await ctx.store.allAudit()).filter((r) => r.action === 'access_denied');
      expect(denied.length).toBe(5);
      expect(denied.every((r) => r.actor === 'Ramesh Sir' && r.source === 'server')).toBe(true);
    });

    it('saves with a revision check: the second device gets 409 and the current copy', async () => {
      const phoneA = await loginAs(ctx, 'u-lakshmi', '1111');
      const phoneB = await loginAs(ctx, 'u-ramesh', '2222');
      const a = await call(ctx, 'PUT', 'classes/3B', { workbook: workbook('3B', ['Asha', 'Ravi'], ['Present', 'Absent']), history: { '2026-12-01': { Asha: 'Present', Ravi: 'Absent' } }, baseRev: 1 }, phoneA);
      expect(a).toMatchObject({ status: 200, data: { rev: 2 } });
      const b = await call(ctx, 'PUT', 'classes/3B', { workbook: workbook('3B', ['Asha', 'Ravi'], ['Absent', 'Absent']), history: {}, baseRev: 1 }, phoneB);
      expect(b.status).toBe(409);
      const current = b.data.current as { rev: number; history: Record<string, unknown>; updatedBy: string };
      expect(current.rev).toBe(2);
      expect(current.updatedBy).toBe("Lakshmi Ma'am");
      expect(current.history['2026-12-01']).toEqual({ Asha: 'Present', Ravi: 'Absent' });
      const got = await call(ctx, 'GET', 'classes/3B', undefined, phoneB);
      expect((got.data.class as { workbook: { sheets: { rows: { Status: string }[] }[] } }).workbook.sheets[0].rows.map((r) => r.Status)).toEqual(['Present', 'Absent']);
    });

    it('lets only one of two simultaneous saves win', async () => {
      const head = await loginAs(ctx, 'u-rao', '9999');
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => call(ctx, 'PUT', 'classes/3B', { workbook: workbook('3B', [`Asha${i}`]), history: {}, baseRev: 1 }, head)),
      );
      expect(results.filter((r) => r.status === 200).length).toBe(1);
      expect(results.filter((r) => r.status === 409).length).toBe(5);
    });

    it('rejects damaged registers and bad class names', async () => {
      const head = await loginAs(ctx, 'u-rao', '9999');
      expect((await call(ctx, 'PUT', 'classes/3B', { workbook: { nope: 1 }, history: {}, baseRev: 0 }, head)).status).toBe(400);
      expect((await call(ctx, 'PUT', `classes/${encodeURIComponent('<script>')}`, { workbook: workbook('x', ['A']), history: {}, baseRev: 0 }, head)).status).toBe(400);
      expect((await call(ctx, 'PUT', 'classes/3B', { workbook: workbook('3B', ['A']), history: {} }, head)).status).toBe(400);
    });

    it('renames a class and moves teacher assignments with it', async () => {
      const head = await loginAs(ctx, 'u-rao', '9999');
      expect((await call(ctx, 'POST', 'classes/3B/rename', { to: '3C' }, head)).status).toBe(200);
      const ramesh = await loginAs(ctx, 'u-ramesh', '2222');
      expect((await call(ctx, 'GET', 'auth/me', undefined, ramesh)).data.user).toMatchObject({ classes: ['3C'] });
      const rec = await call(ctx, 'GET', 'classes/3C', undefined, ramesh);
      expect((rec.data.class as { workbook: { classLabel: string } }).workbook.classLabel).toBe('3C');
    });

    it('manages staff: PIN reset ends old sessions; the last headteacher cannot be removed', async () => {
      const head = await loginAs(ctx, 'u-rao', '9999');
      const ramesh = await loginAs(ctx, 'u-ramesh', '2222');
      expect((await call(ctx, 'PUT', 'staff/u-ramesh', { pin: '4321' }, head)).status).toBe(200);
      expect((await call(ctx, 'GET', 'auth/me', undefined, ramesh)).status).toBe(401);
      await loginAs(ctx, 'u-ramesh', '4321');
      const add = await call(ctx, 'PUT', 'staff/new', { name: 'Priya Ma’am', role: 'teacher', classes: ['6A'], pin: '5555' }, head);
      expect(add.status).toBe(201);
      expect((await call(ctx, 'PUT', 'staff/new', { name: 'priya ma’am', role: 'teacher', pin: '5555' }, head)).status).toBe(409);
      expect((await call(ctx, 'DELETE', 'staff/u-rao', undefined, head)).status).toBe(409);
      expect((await call(ctx, 'PUT', 'staff/u-rao', { role: 'teacher' }, head)).status).toBe(409);
      expect((await call(ctx, 'DELETE', 'staff/u-ramesh', undefined, head)).status).toBe(200);
      expect((await call(ctx, 'POST', 'auth/login', { id: 'u-ramesh', pin: '4321' })).status).toBe(401);
      const list = await call(ctx, 'GET', 'staff', undefined, head);
      expect(JSON.stringify(list.data)).not.toContain('scrypt');
    });

    it('stamps uploaded log events with the logged-in user, dedupes them, and keeps an intact hash chain', async () => {
      const ramesh = await loginAs(ctx, 'u-ramesh', '2222');
      const events = [
        { id: 'e1', at: '2026-12-01T09:00:00Z', action: 'attendance_tap', summary: 'Asha present', classLabel: '3B', details: [], actor: 'Rao Sir' },
        { id: 'e2', at: '2026-12-01T09:01:00Z', action: 'commit', summary: 'Saved', classLabel: '3B', details: [{ a: 1, b: 2 }] },
      ];
      expect((await call(ctx, 'POST', 'audit', { events }, ramesh)).data).toMatchObject({ stored: 2 });
      expect((await call(ctx, 'POST', 'audit', { events }, ramesh)).data).toMatchObject({ stored: 0 });
      const rows = await ctx.store.allAudit();
      const e1 = rows.find((r) => r.id === 'dev-e1')!;
      expect(e1).toMatchObject({ actor: 'Ramesh Sir', claimedActor: 'Rao Sir', source: 'device' });
      expect(verifyChain(rows).ok).toBe(true);
      const head = await loginAs(ctx, 'u-rao', '9999');
      expect((await call(ctx, 'GET', 'audit/verify', undefined, head)).data).toMatchObject({ ok: true });
      expect((await call(ctx, 'GET', 'audit/verify', undefined, ramesh)).status).toBe(403);
      // Teachers see their own and their classes' events only.
      const mine = await call(ctx, 'GET', 'audit', undefined, ramesh);
      expect((mine.data.events as { actor: string }[]).every((r) => r.actor === 'Ramesh Sir')).toBe(true);
    });

    it('detects an edited, removed or reordered log row', async () => {
      const t = await loginAs(ctx, 'u-ramesh', '2222');
      await call(ctx, 'POST', 'audit', { events: [1, 2, 3].map((i) => ({ id: `x${i}`, at: '2026-12-01T09:00:00Z', action: 'commit', summary: `s${i}`, classLabel: '3B', details: [] })) }, t);
      const rows = await ctx.store.allAudit();
      expect(verifyChain(rows).ok).toBe(true);
      expect(verifyChain(rows.map((r, i) => (i === 2 ? { ...r, summary: 'changed' } : r)))).toMatchObject({ ok: false, brokenAt: rows[2].seq });
      expect(verifyChain(rows.filter((_, i) => i !== 1)).ok).toBe(false);
      expect(verifyChain([rows[0], rows[2], rows[1], ...rows.slice(3)]).ok).toBe(false);
    });

    it('proxies AI calls with the server key, only for logged-in staff, and rate-limits them', async () => {
      expect((await call(ctx, 'POST', 'proxy/groq/chat', { messages: [] })).status).toBe(401);
      const t = await loginAs(ctx, 'u-lakshmi', '1111');
      const r = await call(ctx, 'POST', 'proxy/groq/chat', { messages: [] }, t);
      expect(r.status).toBe(200);
      expect(ctx.upstream[0].url).toBe('https://api.groq.com/openai/v1/chat/completions');
      expect(ctx.upstream[0].headers.authorization).toBe('Bearer gsk_server_side');
      await call(ctx, 'POST', 'proxy/gemini/gemini-2.5-flash', {}, t);
      expect(ctx.upstream[1].url).toContain('/models/gemini-2.5-flash:generateContent');
      expect(ctx.upstream[1].headers['x-goog-api-key']).toBe('gem_server_side');
      expect((await call(ctx, 'POST', 'proxy/gemini/..%2Fevil', {}, t)).status).toBe(400);
      expect((await call(ctx, 'POST', 'proxy/sarvam/stt', {}, t)).status).toBe(503);
      expect((await call(ctx, 'POST', 'proxy/groq/stt', {}, t)).status).toBe(404);
      let last = 0;
      for (let i = 0; i < 30; i++) last = (await call(ctx, 'POST', 'proxy/groq/chat', {}, t)).status;
      expect(last).toBe(429);
    });

    it('creates the first headteacher only with the setup code and only once', async () => {
      const store = await makeStore();
      const app = createApp({ store, env: { SESSION_SECRET: SECRET, SETUP_TOKEN: 'setup-123' }, now: () => clock });
      const c: Ctx = { app, store, upstream: [] };
      expect((await call(c, 'GET', 'health')).data).toMatchObject({ needsSetup: true, demo: false });
      expect((await call(c, 'POST', 'setup', { setupToken: 'wrong', name: 'Head Teacher', pin: '1234' })).status).toBe(403);
      const ok = await call(c, 'POST', 'setup', { setupToken: 'setup-123', name: 'Head Teacher', pin: '1234' });
      expect(ok.status).toBe(201);
      expect((await call(c, 'POST', 'setup', { setupToken: 'setup-123', name: 'Someone Else', pin: '1234' })).status).toBe(409);
      expect((await call(c, 'GET', 'auth/me', undefined, ok.data.token as string)).data.user).toMatchObject({ role: 'headteacher' });
    });
  });
}

suite('memory', async () => createMemoryStore());

const PG = process.env.TEST_DATABASE_URL;
if (PG) {
  const opened: Store[] = [];
  suite('postgres', async () => {
    const store = createPostgresStore(PG, { max: 8 });
    opened.push(store);
    await store.init();
    // Fresh tables for each test.
    const { default: postgres } = await import('postgres');
    const sql = postgres(PG, { onnotice: () => {} });
    await sql`truncate sf_staff, sf_classes, sf_audit, sf_rate`;
    await sql.end();
    return store;
  });
  afterAll(async () => {
    for (const s of opened) await s.close();
  });
}

describe('server without configuration', () => {
  it('reports itself as not set up and refuses data routes', async () => {
    const app = createApp({ store: null, env: {} });
    const h = await app(new Request('http://x/api/health'));
    expect(await h.json()).toMatchObject({ server: true, configured: false });
    expect((await app(new Request('http://x/api/classes'))).status).toBe(503);
  });
  it('refuses a short SESSION_SECRET', async () => {
    const app = createApp({ store: createMemoryStore(), env: { SESSION_SECRET: 'short' } });
    expect((await app(new Request('http://x/api/auth/staff'))).status).toBe(503);
  });
});
