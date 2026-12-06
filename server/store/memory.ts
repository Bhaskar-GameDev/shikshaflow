import { GENESIS, rowHash } from '../chain.js';
import type { AttendanceHistory, AuditInput, AuditRow, ClassMetaRow, ClassRecord, PutResult, StaffRow, Store } from '../types.js';

/**
 * In-memory store: used by the tests and by `npm run dev` when no database is configured
 * (SHIKSHAFLOW_DEV_MEMORY=1). Same contract as the Postgres store; nothing survives a restart.
 */
export function createMemoryStore(): Store {
  const staff = new Map<string, StaffRow>();
  const classes = new Map<string, ClassRecord>();
  const audit: AuditRow[] = [];
  const auditIds = new Set<string>();
  const hits = new Map<string, number[]>();
  const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

  return {
    async init() {},
    async listStaff() {
      return [...staff.values()].map(clone);
    },
    async getStaff(id) {
      return clone(staff.get(id) ?? null);
    },
    async saveStaff(row) {
      staff.set(row.id, clone(row));
    },
    async deleteStaff(id) {
      staff.delete(id);
    },

    async listClasses(): Promise<ClassMetaRow[]> {
      return [...classes.values()].map(({ label, fileName, rev, updatedAt, updatedBy }) => ({ label, fileName, rev, updatedAt, updatedBy }));
    },
    async getClass(label) {
      return clone(classes.get(label) ?? null);
    },
    async putClass(label, data: { workbook: unknown; history: AttendanceHistory; fileName: string }, baseRev, actor): Promise<PutResult> {
      const cur = classes.get(label);
      if ((cur?.rev ?? 0) !== baseRev) return { ok: false, current: clone(cur ?? null) };
      const rev = baseRev + 1;
      classes.set(label, clone({ label, fileName: data.fileName, rev, updatedAt: new Date().toISOString(), updatedBy: actor, workbook: data.workbook, history: data.history }));
      return { ok: true, rev };
    },
    async deleteClass(label) {
      return classes.delete(label);
    },
    async renameClass(oldLabel, newLabel, actor) {
      const cur = classes.get(oldLabel);
      if (!cur || classes.has(newLabel)) return false;
      classes.delete(oldLabel);
      classes.set(newLabel, { ...cur, label: newLabel, rev: cur.rev + 1, updatedAt: new Date().toISOString(), updatedBy: actor });
      return true;
    },

    async appendAudit(events: AuditInput[], actor, source) {
      let n = 0;
      for (const e of events) {
        if (auditIds.has(e.id)) continue;
        const prev = audit[audit.length - 1];
        const base = { ...clone(e), seq: audit.length + 1, actor: actor.name, role: actor.role, source, prevHash: prev ? prev.hash : GENESIS };
        audit.push({ ...base, hash: rowHash(base) });
        auditIds.add(e.id);
        n++;
      }
      return n;
    },
    async listAudit(limit) {
      return clone(audit.slice(-limit).reverse());
    },
    async allAudit() {
      return clone(audit);
    },

    async rateHit(key, windowMs, max, now) {
      const list = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
      list.push(now);
      hits.set(key, list);
      return list.length <= max;
    },
    async close() {},
  };
}
