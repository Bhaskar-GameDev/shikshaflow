import postgres from 'postgres';
import { GENESIS, rowHash } from '../chain.js';
import type { AuditInput, AuditRow, ClassMetaRow, ClassRecord, PutResult, Role, StaffRow, Store } from '../types.js';

/**
 * Postgres store (any hosted Postgres: Neon, Supabase, Vercel Postgres, RDS...).
 *
 * Registers, history and log details are stored as JSON text, not jsonb: jsonb reorders object
 * keys, which would change the bytes the activity-log hashes were computed over.
 */

const SCHEMA = `
create table if not exists sf_staff (
  id text primary key,
  name text not null,
  role text not null check (role in ('teacher','headteacher')),
  classes text not null default '[]',
  pin_hash text not null,
  failed_count integer not null default 0,
  locked_until bigint not null default 0,
  token_version integer not null default 1
);
create table if not exists sf_classes (
  label text primary key,
  file_name text not null,
  rev integer not null,
  updated_at timestamptz not null default now(),
  updated_by text not null,
  workbook text not null,
  history text not null
);
create table if not exists sf_audit (
  seq bigint primary key,
  id text not null unique,
  at text not null,
  action text not null,
  summary text not null,
  class_label text not null,
  details text not null,
  claimed_actor text,
  actor text not null,
  role text not null,
  source text not null,
  prev_hash text not null,
  hash text not null
);
create table if not exists sf_rate (
  key text not null,
  bucket bigint not null,
  hits integer not null,
  primary key (key, bucket)
);
`;

/** Lock id that serialises appends to the hash chain. */
const AUDIT_LOCK = 4_242_001;

interface StaffDb {
  id: string;
  name: string;
  role: string;
  classes: string;
  pin_hash: string;
  failed_count: number;
  locked_until: string | number;
  token_version: number;
}

const toStaff = (r: StaffDb): StaffRow => ({
  id: r.id,
  name: r.name,
  role: r.role as Role,
  classes: JSON.parse(r.classes) as string[],
  pinHash: r.pin_hash,
  failedCount: r.failed_count,
  lockedUntil: Number(r.locked_until),
  tokenVersion: r.token_version,
});

interface ClassDb {
  label: string;
  file_name: string;
  rev: number;
  updated_at: Date;
  updated_by: string;
  workbook?: string;
  history?: string;
}

const toMeta = (r: ClassDb): ClassMetaRow => ({
  label: r.label,
  fileName: r.file_name,
  rev: r.rev,
  updatedAt: new Date(r.updated_at).toISOString(),
  updatedBy: r.updated_by,
});

const toRecord = (r: ClassDb): ClassRecord => ({ ...toMeta(r), workbook: JSON.parse(r.workbook ?? 'null'), history: JSON.parse(r.history ?? '{}') });

interface AuditDb {
  seq: string | number;
  id: string;
  at: string;
  action: string;
  summary: string;
  class_label: string;
  details: string;
  claimed_actor: string | null;
  actor: string;
  role: string;
  source: string;
  prev_hash: string;
  hash: string;
}

const toAudit = (r: AuditDb): AuditRow => ({
  seq: Number(r.seq),
  id: r.id,
  at: r.at,
  action: r.action,
  summary: r.summary,
  classLabel: r.class_label,
  details: JSON.parse(r.details) as unknown[],
  ...(r.claimed_actor !== null ? { claimedActor: r.claimed_actor } : {}),
  actor: r.actor,
  role: r.role,
  source: r.source as AuditRow['source'],
  prevHash: r.prev_hash,
  hash: r.hash,
});

export function createPostgresStore(url: string, opts: { max?: number } = {}): Store {
  // Serverless functions each hold their own pool: keep it small. `prepare: false` works with
  // transaction-mode poolers (PgBouncer, Supavisor, Neon's pooled endpoint).
  const sql = postgres(url, { max: opts.max ?? 3, prepare: false, idle_timeout: 20, onnotice: () => {} });
  let ready: Promise<void> | null = null;

  return {
    init() {
      ready ??= sql.unsafe(SCHEMA).then(() => undefined);
      return ready;
    },

    async listStaff() {
      const rows = await sql<StaffDb[]>`select * from sf_staff order by name`;
      return rows.map(toStaff);
    },
    async getStaff(id) {
      const rows = await sql<StaffDb[]>`select * from sf_staff where id = ${id}`;
      return rows[0] ? toStaff(rows[0]) : null;
    },
    async saveStaff(s) {
      await sql`
        insert into sf_staff (id, name, role, classes, pin_hash, failed_count, locked_until, token_version)
        values (${s.id}, ${s.name}, ${s.role}, ${JSON.stringify(s.classes)}, ${s.pinHash}, ${s.failedCount}, ${s.lockedUntil}, ${s.tokenVersion})
        on conflict (id) do update set name = excluded.name, role = excluded.role, classes = excluded.classes,
          pin_hash = excluded.pin_hash, failed_count = excluded.failed_count, locked_until = excluded.locked_until,
          token_version = excluded.token_version`;
    },
    async deleteStaff(id) {
      await sql`delete from sf_staff where id = ${id}`;
    },

    async listClasses() {
      const rows = await sql<ClassDb[]>`select label, file_name, rev, updated_at, updated_by from sf_classes order by label`;
      return rows.map(toMeta);
    },
    async getClass(label) {
      const rows = await sql<ClassDb[]>`select * from sf_classes where label = ${label}`;
      return rows[0] ? toRecord(rows[0]) : null;
    },
    async putClass(label, data, baseRev, actor): Promise<PutResult> {
      const wb = JSON.stringify(data.workbook);
      const hist = JSON.stringify(data.history);
      // A single statement each way, so two devices saving at once cannot both win.
      const rows =
        baseRev === 0
          ? await sql<{ rev: number }[]>`
              insert into sf_classes (label, file_name, rev, updated_by, workbook, history)
              values (${label}, ${data.fileName}, 1, ${actor}, ${wb}, ${hist})
              on conflict (label) do nothing returning rev`
          : await sql<{ rev: number }[]>`
              update sf_classes set file_name = ${data.fileName}, rev = rev + 1, updated_at = now(), updated_by = ${actor},
                workbook = ${wb}, history = ${hist}
              where label = ${label} and rev = ${baseRev} returning rev`;
      if (rows[0]) return { ok: true, rev: rows[0].rev };
      const cur = await sql<ClassDb[]>`select * from sf_classes where label = ${label}`;
      return { ok: false, current: cur[0] ? toRecord(cur[0]) : null };
    },
    async deleteClass(label) {
      const rows = await sql`delete from sf_classes where label = ${label} returning label`;
      return rows.length > 0;
    },
    async renameClass(oldLabel, newLabel, actor) {
      try {
        const rows = await sql`
          update sf_classes set label = ${newLabel}, rev = rev + 1, updated_at = now(), updated_by = ${actor}
          where label = ${oldLabel} returning label`;
        return rows.length > 0;
      } catch (e) {
        if ((e as { code?: string }).code === '23505') return false; // new label already taken
        throw e;
      }
    },

    async appendAudit(events: AuditInput[], actor, source) {
      if (events.length === 0) return 0;
      return sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(${AUDIT_LOCK})`;
        const ids = events.map((e) => e.id);
        const existing = new Set((await tx<{ id: string }[]>`select id from sf_audit where id = any(${ids})`).map((r) => r.id));
        const last = await tx<{ seq: string; hash: string }[]>`select seq, hash from sf_audit order by seq desc limit 1`;
        let seq = last[0] ? Number(last[0].seq) : 0;
        let prev = last[0]?.hash ?? GENESIS;
        // Each row's hash is worked out here, from the row before it, so the chain is fixed before
        // anything is written: the rows go in together instead of one round trip each. A phone
        // sending 200 events used to hold this lock - the one every other write waits on - for as
        // long as 200 round trips take.
        const rows = events.flatMap((e) => {
          if (existing.has(e.id)) return [];
          existing.add(e.id);
          seq++;
          const hash = rowHash({ ...e, seq, actor: actor.name, role: actor.role, source, prevHash: prev });
          const row = {
            seq,
            id: e.id,
            at: e.at,
            action: e.action,
            summary: e.summary,
            class_label: e.classLabel,
            details: JSON.stringify(e.details),
            claimed_actor: e.claimedActor ?? null,
            actor: actor.name,
            role: actor.role,
            source,
            prev_hash: prev,
            hash,
          };
          prev = hash;
          return [row];
        });
        if (rows.length > 0) await tx`insert into sf_audit ${tx(rows)}`;
        return rows.length;
      });
    },
    async listAudit(limit) {
      const rows = await sql<AuditDb[]>`select * from sf_audit order by seq desc limit ${limit}`;
      return rows.map(toAudit);
    },
    async allAudit() {
      const rows = await sql<AuditDb[]>`select * from sf_audit order by seq`;
      return rows.map(toAudit);
    },

    async rateHit(key, windowMs, max, now) {
      // Fixed windows: cheap, one row per key per window, old rows swept occasionally.
      const bucket = Math.floor(now / windowMs);
      const rows = await sql<{ hits: number }[]>`
        insert into sf_rate (key, bucket, hits) values (${key}, ${bucket}, 1)
        on conflict (key, bucket) do update set hits = sf_rate.hits + 1 returning hits`;
      if (Math.random() < 0.02) await sql`delete from sf_rate where bucket < ${bucket - 2} and key like ${key.split(':')[0] + ':%'}`;
      return (rows[0]?.hits ?? 1) <= max;
    },
    async close() {
      await sql.end({ timeout: 5 });
    },
  };
}
