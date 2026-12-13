import { readJson, writeJson } from '../lib/persist';
import { ensureStudentIds } from '../lib/students';
import { historyToIds } from '../lib/studentHistory';
import {
  KEYS,
  SCHEMA_VERSION_KEY,
  loadAttendanceHistory,
  loadClassList,
  loadClassWorkbook,
  loadWorkbook,
  saveActiveClassLabel,
  saveAttendanceHistory,
  saveClassList,
  saveClassWorkbook,
} from './storage';

/**
 * Versioned storage migrations.
 *
 * The stored format used to change without a version, so old data was "repaired" by guessing
 * (the copied-day heuristic that deleted genuine attendance days, SF-10). Now every change to the
 * stored format is a numbered step that runs exactly once per device, in order, before the app
 * reads anything. A step must be safe to re-run on data it already converted.
 */

export interface Migration {
  to: number;
  name: string;
  run: () => void;
}

const MIGRATIONS: Migration[] = [];

/** Registers a migration step (called by modules that own a stored format). Kept sorted by version. */
export function registerMigration(m: Migration): void {
  if (MIGRATIONS.some((x) => x.to === m.to)) return;
  MIGRATIONS.push(m);
  MIGRATIONS.sort((a, b) => a.to - b.to);
}

export function currentSchemaVersion(): number {
  return MIGRATIONS.reduce((n, m) => Math.max(n, m.to), 0);
}

let firstLaunch = false;
/** True when this device had no ShikshaFlow data at all before this launch (the demo is seeded then). */
export function isFirstLaunch(): boolean {
  return firstLaunch;
}

function hasAppData(): boolean {
  try {
    return Object.keys(window.localStorage).some(
      (k) => k.startsWith('shikshaflow.') && k !== 'shikshaflow.users.v1' && k !== 'shikshaflow.audit.v1' && k !== SCHEMA_VERSION_KEY,
    );
  } catch {
    return false;
  }
}

export interface MigrationResult {
  from: number;
  to: number;
  applied: string[];
  firstLaunch: boolean;
}

/** Brings stored data up to the current version. Call once, before the store first reads storage. */
export function runMigrations(): MigrationResult {
  const stored = readJson(SCHEMA_VERSION_KEY);
  const target = currentSchemaVersion();
  if (typeof stored !== 'number') {
    if (!hasAppData()) {
      writeJson(KEYS.demoPending, true);
      firstLaunch = true;
      writeJson(SCHEMA_VERSION_KEY, target);
      return { from: target, to: target, applied: [], firstLaunch: true };
    }
  }
  const from = typeof stored === 'number' ? stored : 0;
  firstLaunch = false;
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (m.to <= from) continue;
    m.run();
    applied.push(m.name);
    // Record each step as it finishes, so a crash mid-way never re-runs a finished step.
    writeJson(SCHEMA_VERSION_KEY, m.to);
  }
  if (from < target && applied.length === 0) writeJson(SCHEMA_VERSION_KEY, target);
  return { from, to: Math.max(from, target), applied, firstLaunch: false };
}

/** Test hook. */
export function resetMigrationStateForTests(): void {
  firstLaunch = false;
}

// ── Step 1: one storage location per class ──
// Before multi-class, the register lived in `workbook.v1`; later it was also mirrored there on
// every save, doubling storage use. Move a lone legacy register into class storage, then drop the
// mirror and the flags of the removed copied-day repair.
registerMigration({
  to: 1,
  name: 'Move the legacy register into class storage; drop the duplicate copy',
  run: () => {
    const legacy = loadWorkbook();
    if (loadClassList().length === 0 && legacy && !legacy.isDemo && legacy.classLabel && legacy.sheets.some((s) => s.rows.length > 0)) {
      saveClassWorkbook(legacy.classLabel, legacy);
      saveClassList([{ label: legacy.classLabel, fileName: legacy.fileName, createdAt: new Date().toISOString() }]);
      saveActiveClassLabel(legacy.classLabel);
    }
    try {
      window.localStorage.removeItem(KEYS.workbook);
      for (const k of Object.keys(window.localStorage)) if (k.startsWith('shikshaflow.dayRepair.')) window.localStorage.removeItem(k);
    } catch {
      /* storage blocked */
    }
  },
});

// ── Step 2: a permanent ID for every student ──
// Student names were the only identity, so a rename orphaned the student's history (SF-17).
registerMigration({
  to: 2,
  name: 'Give every student a permanent Student_ID',
  run: () => {
    for (const { label } of loadClassList()) {
      const wb = loadClassWorkbook(label);
      if (!wb) continue;
      const withIds = ensureStudentIds(wb);
      if (withIds !== wb) saveClassWorkbook(label, withIds, { force: true });
    }
  },
});

// ── Step 3: dated attendance stored by Student_ID ──
// The history was keyed by student name: a rename had to rewrite every day, a second phone that had
// not seen the rename saved its day under the old name, and a new student with a former student's
// name inherited that student's days. Names of students who are no longer in the register move to
// `workbook.left`, so their days are kept and still named in the Excel backup.
registerMigration({
  to: 3,
  name: 'Store dated attendance by Student_ID',
  run: () => {
    for (const { label } of loadClassList()) {
      const stored = loadClassWorkbook(label);
      if (!stored) continue;
      const wb = ensureStudentIds(stored);
      const before = loadAttendanceHistory(label);
      const out = historyToIds(before, wb);
      // The register first: a history on IDs beside a register without them would show no attendance.
      if (out.workbook !== stored && saveClassWorkbook(label, out.workbook, { force: true }) === 'failed') continue;
      if (out.history !== before) saveAttendanceHistory(label, out.history);
    }
  },
});
