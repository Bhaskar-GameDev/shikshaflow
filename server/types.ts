/**
 * ShikshaFlow school server: shared types.
 *
 * The browser app works on its own (everything on the phone). When a school server is configured
 * (DATABASE_URL + SESSION_SECRET), the server becomes the source of truth for staff accounts,
 * class registers, dated attendance and the activity log, and holds the AI / speech API keys so
 * they never reach the browser (RC-1 in docs/TECHNICAL_ASSESSMENT.md).
 */

export type Role = 'teacher' | 'headteacher';

export interface StaffRow {
  id: string;
  name: string;
  role: Role;
  classes: string[];
  /** scrypt hash of the PIN: "scrypt$<salt hex>$<hash hex>". */
  pinHash: string;
  failedCount: number;
  /** Epoch ms; 0 = not locked. */
  lockedUntil: number;
  /** Bumped on PIN reset or removal, so older session tokens stop working. */
  tokenVersion: number;
}

/** Public part of a staff member (what the login screen and the app see). */
export interface StaffPublic {
  id: string;
  name: string;
  role: Role;
  classes: string[];
}

export type DayStatus = 'Present' | 'Absent' | '';
export type AttendanceHistory = Record<string, Record<string, DayStatus>>;

export interface ClassMetaRow {
  label: string;
  fileName: string;
  rev: number;
  updatedAt: string;
  updatedBy: string;
}

export interface ClassRecord extends ClassMetaRow {
  /** The register (tabs, columns, rows) exactly as the app stores it. */
  workbook: unknown;
  history: AttendanceHistory;
}

export type PutResult = { ok: true; rev: number } | { ok: false; current: ClassRecord | null };

export interface AuditInput {
  /** Client-generated id (dedupe); the server makes one for its own events. */
  id: string;
  at: string;
  action: string;
  summary: string;
  classLabel: string;
  details: unknown[];
  /** Who the browser says did it (kept for comparison; the server trusts the session). */
  claimedActor?: string;
}

export interface AuditRow extends AuditInput {
  seq: number;
  actor: string;
  role: string;
  /** Where the event came from: 'server' (recorded by the server itself) or 'device'. */
  source: 'server' | 'device';
  /** sha256(prevHash + canonical event): editing or deleting any row breaks every later hash. */
  hash: string;
  prevHash: string;
}

export interface Store {
  init(): Promise<void>;
  listStaff(): Promise<StaffRow[]>;
  getStaff(id: string): Promise<StaffRow | null>;
  /** Insert or replace by id. */
  saveStaff(row: StaffRow): Promise<void>;
  deleteStaff(id: string): Promise<void>;

  listClasses(): Promise<ClassMetaRow[]>;
  getClass(label: string): Promise<ClassRecord | null>;
  /**
   * Atomic compare-and-set: writes only when the stored revision equals `baseRev` (0 = the class
   * must not exist yet). Otherwise returns the current record so the device can show it.
   */
  putClass(label: string, data: { workbook: unknown; history: AttendanceHistory; fileName: string }, baseRev: number, actor: string): Promise<PutResult>;
  deleteClass(label: string): Promise<boolean>;
  renameClass(oldLabel: string, newLabel: string, actor: string): Promise<boolean>;

  /** Appends to the hash-chained log. Events whose id is already stored are skipped. */
  appendAudit(events: AuditInput[], actor: { name: string; role: string }, source: 'server' | 'device'): Promise<number>;
  listAudit(limit: number): Promise<AuditRow[]>;
  /** All rows in order (for chain verification). */
  allAudit(): Promise<AuditRow[]>;

  /** Counts a hit for `key` in a sliding window; false when `max` is exceeded. */
  rateHit(key: string, windowMs: number, max: number, now: number): Promise<boolean>;
  close(): Promise<void>;
}
