import { writeRaw } from './persist';
import { useSyncExternalStore } from 'react';
import type { Mutation, Plan } from '../agent';
import type { CellValue } from '../types';
import { toISODate } from './dates';

/**
 * Activity log: who did what, when, in which class, to which student.
 * Append-only from the app's point of view; survives "Clear register".
 * Any module can log; the logged-in staff member is set once by the app shell.
 */

export type AuditAction =
  | 'commit'
  | 'undo'
  | 'cell_edit'
  | 'attendance_tap'
  | 'mark_all_present'
  | 'row_add'
  | 'row_delete'
  | 'students_saved'
  | 'sheet_change'
  | 'mdm_sync'
  | 'sms_queued'
  | 'sms_opened'
  | 'sms_sent'
  | 'sms_deleted'
  | 'reading_check'
  | 'class_create'
  | 'class_rename'
  | 'class_delete'
  | 'upload'
  | 'export'
  | 'demo_loaded'
  | 'register_cleared'
  | 'settings'
  | 'login'
  | 'login_failed'
  | 'lockout'
  | 'logout'
  | 'staff_change'
  | 'access_denied'
  | 'storage_full'
  | 'tab_conflict';

export const ACTION_LABEL: Record<AuditAction, string> = {
  commit: 'Saved by voice',
  undo: 'Undo',
  cell_edit: 'Cell edited',
  attendance_tap: 'Attendance tapped',
  mark_all_present: 'Marked all present',
  row_add: 'Row added',
  row_delete: 'Row deleted',
  students_saved: 'Student list changed',
  sheet_change: 'Sheet structure changed',
  mdm_sync: 'MDM synced',
  sms_queued: 'SMS queued',
  sms_opened: 'SMS app opened',
  sms_sent: 'SMS sent',
  sms_deleted: 'SMS deleted',
  reading_check: 'Reading check',
  class_create: 'Class created',
  class_rename: 'Class renamed',
  class_delete: 'Class deleted',
  upload: 'Workbook uploaded',
  export: 'Exported',
  demo_loaded: 'Demo data loaded',
  register_cleared: 'Register cleared',
  settings: 'Settings changed',
  login: 'Logged in',
  login_failed: 'Wrong PIN',
  lockout: 'PIN locked',
  logout: 'Logged out',
  staff_change: 'Staff changed',
  access_denied: 'Access refused',
  storage_full: 'Not saved (storage)',
  tab_conflict: 'Changed in another tab',
};

/** Groups for the filter chips. */
export const ACTION_GROUP: Record<AuditAction, 'attendance' | 'records' | 'messages' | 'reading' | 'access' | 'admin'> = {
  commit: 'records',
  undo: 'records',
  cell_edit: 'records',
  attendance_tap: 'attendance',
  mark_all_present: 'attendance',
  row_add: 'records',
  row_delete: 'records',
  students_saved: 'records',
  sheet_change: 'admin',
  mdm_sync: 'records',
  sms_queued: 'messages',
  sms_opened: 'messages',
  sms_sent: 'messages',
  sms_deleted: 'messages',
  reading_check: 'reading',
  class_create: 'admin',
  class_rename: 'admin',
  class_delete: 'admin',
  upload: 'admin',
  export: 'admin',
  demo_loaded: 'admin',
  register_cleared: 'admin',
  settings: 'admin',
  login: 'access',
  login_failed: 'access',
  lockout: 'access',
  logout: 'access',
  staff_change: 'access',
  access_denied: 'access',
  storage_full: 'admin',
  tab_conflict: 'admin',
};

export interface AuditDetail {
  text: string;
  /** Set when the line is about one student, so their profile can show it. */
  student?: string;
  /** True for attendance status changes, so "who marked X absent" is one filter away. */
  attendance?: boolean;
}

export interface AuditEvent {
  id: string;
  /** "2026-11-29 09:12:05", local time. */
  at: string;
  actor: string;
  role: string;
  classLabel: string;
  action: AuditAction;
  summary: string;
  details: AuditDetail[];
}

export const AUDIT_KEY = 'shikshaflow.audit.v1';

/**
 * File name for the activity-log download, by the phone's own calendar date. toISOString() is UTC,
 * so a download at 01:00 IST used to be named with yesterday's date (SF-44).
 */
export function activityCsvFileName(now: Date): string {
  return `ShikshaFlow_activity_${toISODate(now)}.csv`;
}
const LIMIT = 3000;

let actor = { name: 'Unknown', role: '' };
let events: AuditEvent[] = load();
const listeners = new Set<() => void>();

function load(): AuditEvent[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(AUDIT_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v.filter((e) => typeof e === 'object' && e && typeof (e as AuditEvent).id === 'string') as AuditEvent[]) : [];
  } catch {
    return [];
  }
}

/**
 * Newest first, one entry per id. Two tabs (or a tab that missed an update) each hold part of the
 * log; merging instead of overwriting means neither tab's events are lost (SF-09).
 */
export function mergeEvents(a: AuditEvent[], b: AuditEvent[]): AuditEvent[] {
  const byId = new Map<string, AuditEvent>();
  for (const e of [...a, ...b]) if (!byId.has(e.id)) byId.set(e.id, e);
  // Stable sort on the timestamp only: events in the same second keep the order they were logged in.
  return [...byId.values()].sort((x, y) => (x.at === y.at ? 0 : x.at < y.at ? 1 : -1)).slice(0, LIMIT);
}

/** The log text this tab last wrote (or merged in full). While storage still holds exactly this, nothing new is in it. */
let lastSeenRaw: string | null = null;

function persist(): void {
  // Another tab may have logged events since this tab last looked. Re-parsing the whole stored log
  // on every event froze each tap for tens of milliseconds on a slow phone once the log was full,
  // so storage is only re-read when its text is not the text this tab last wrote.
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(AUDIT_KEY);
  } catch {
    /* storage unavailable - writeRaw below reports it */
  }
  if (raw !== null && raw !== lastSeenRaw) events = mergeEvents(events, load());
  // A full phone used to drop the oldest HALF of the log silently. Now the write simply fails,
  // the events stay in memory for this session, and the store warns that storage is full.
  const out = JSON.stringify(events);
  if (writeRaw(AUDIT_KEY, out)) lastSeenRaw = out;
}

/** Another tab changed the log: take its events too. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== AUDIT_KEY && e.key !== null) return;
    events = e.key === null ? load() : mergeEvents(events, load());
    listeners.forEach((l) => l());
  });
}

const pad = (n: number): string => String(n).padStart(2, '0');
export function auditTime(d = new Date()): string {
  return `${toISODate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Called by the app shell whenever someone logs in or out. */
export function setAuditActor(name: string, role: string): void {
  actor = { name, role };
}

export function logEvent(
  action: AuditAction,
  summary: string,
  opts: { classLabel?: string; details?: AuditDetail[]; actor?: { name: string; role: string } } = {},
): void {
  const who = opts.actor ?? actor;
  const event: AuditEvent = {
    id: `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    at: auditTime(),
    actor: who.name,
    role: who.role,
    classLabel: opts.classLabel ?? '',
    action,
    summary,
    details: opts.details ?? [],
  };
  events = [event, ...events].slice(0, LIMIT);
  persist();
  listeners.forEach((l) => l());
}

export function getEvents(): AuditEvent[] {
  return events;
}

/** Test hook. */
export function resetAuditForTests(): void {
  events = [];
  actor = { name: 'Unknown', role: '' };
  lastSeenRaw = null;
}

export function useAuditLog(): AuditEvent[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => events,
    () => events,
  );
}

const show = (v: CellValue): string => (v === null || v === '' ? '(empty)' : String(v));

/** One readable line per meaningful cell change; derived timestamps are left out. */
export function describeMutation(m: Mutation, attendanceSheet: string | null, statusCol: string | null): AuditDetail {
  // Student rows are labelled "Roll 04 · Arjun Reddy" (or just the name on an attendance tab without roll numbers);
  // MDM / diary rows are "2026-11-29 · 6A" and are not about a student.
  const student = /^Roll /.test(m.rowLabel)
    ? m.rowLabel.split('·').pop()!.trim()
    : m.sheet === attendanceSheet && !m.rowLabel.includes('·')
      ? m.rowLabel
      : undefined;
  if (m.sheet === attendanceSheet && m.column === statusCol && student) {
    return { text: `${student}: ${show(m.oldValue)} → ${show(m.newValue)}`, student, attendance: true };
  }
  const where = m.isNewRow ? `${m.rowLabel} (new row)` : m.rowLabel;
  return { text: `[${m.sheet}] ${where} · ${m.column.replace(/_/g, ' ')}: ${show(m.oldValue)} → ${show(m.newValue)}`, student };
}

export function describePlanForAudit(plan: Plan, attendanceSheet: string | null, statusCol: string | null): AuditDetail[] {
  const lines = plan.mutations.filter((m) => !m.derived).map((m) => describeMutation(m, attendanceSheet, statusCol));
  for (const r of plan.studentRemovals ?? []) lines.push({ text: `Removed student ${r.name}${r.roll ? ` (Roll ${r.roll})` : ''}`, student: r.name });
  for (const d of plan.smsDrafts) lines.push({ text: `SMS queued for parent of ${d.studentName} (${d.lang})`, student: d.studentName });
  return lines;
}
