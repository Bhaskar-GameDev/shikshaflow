import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  NOISE_MESSAGE,
  assessSignal,
  applyFix,
  applyPlan,
  applyUndo,
  buildPlan,
  describePlan,
  describeUnchanged,
  detectCommand,
  splitByClass,
  detectLanguage,
  inspectWorkbook,
  coreColumns,
  runPipeline,
  type Plan,
  type PlanFix,
  type SmsEdit,
  type StagedState,
  type TraceStep,
} from '../agent';
import { applyRevision } from '../agent/followUp';
import { answerRegisterQuery, spokenChangeDay, type QueryAnswer } from '../agent/query';
import { nextStaged, runTurn } from '../agent/turn';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import { DEMO_CLASSES, buildDemoRegister } from '../data/demoClasses';
import type { ReadingCheck } from '../lib/reading';
import { smsNotSent, smsOpened, smsSent } from '../lib/smsQueue';
import { estimateSavedSeconds } from '../lib/timeSaved';
import { describePlanForAudit, logEvent } from '../lib/audit';
import { normalizeDateCell, toDisplayDate, toISODate, toTimestamp, uid } from '../lib/dates';
import { atDate, classifyStatus, hydrateDay, recordDay, snapshotDay, type DayStatus } from '../lib/dayAttendance';
import {
  draftChangeCount,
  draftInScope,
  draftPlan,
  emptyDraft,
  markRestPresent as draftMarkRest,
  mealsPlan,
  setDraftMark,
  type AttendanceDraft,
} from '../lib/attendanceDraft';
import { phrase, spokenPlan, type Spoken } from '../lib/phrases';
import { speak, stopSpeaking } from '../lib/speech';
import type { ParsedUpload } from '../lib/xlsxIO';
import { loadXlsx, xlsxIfLoaded } from '../lib/xlsxLoader';
import {
  DEFAULT_GROQ_MODEL,
  DEFAULT_SETTINGS,
  effectiveGeminiKey,
  effectiveGroqKey,
  SMS_TAB,
  type AttendanceHistory,
  type Lang,
  type Settings,
  type SmsItem,
  type StoredHistory,
  type SyncRecord,
  type UndoRecord,
  type Workbook,
} from '../types';
import {
  KEYS,
  clearAll,
  loadSettings,
  loadSmsQueue,
  loadSyncLog,
  loadUndoStack,
  save,
  type ClassMeta,
  loadClassList,
  saveClassList,
  loadActiveClassLabel,
  saveActiveClassLabel,
  loadClassWorkbook,
  classWorkbookKey,
  attHistoryKey,
  classChangedElsewhere,
  saveClassWorkbook,
  deleteClassWorkbook,
  loadAttendanceHistory,
  saveAttendanceHistory,
  loadReadingChecks,
  readingKey,
  saveReadingChecks,
} from './storage';
import type { SignalLevel } from '../voice/signal';
import { serverInfo, serverMode } from '../lib/schoolServer';
import { classDeleted, classRenamed, onPushed, onRemoteChange, onSyncNotice, useServerSync } from '../lib/serverSync';
import { ensureStudentIds, renameInReadingChecks, renameInWorkbook, type Rename } from '../lib/students';
import { adoptStudentIds, asStored, historyByName, historyToIds, rosterOf, trackLeft, withLeft, type RosterStudent } from '../lib/studentHistory';
import { readJson, writeBatch, onWriteFailure, onWriteSuccess, type BatchResult, type StorageChange, type WriteFailure } from '../lib/persist';
import { readRegisterSnapshot, registerStamp, saveRegisterBatch, type RegisterSnapshot } from './registerBatch';

export interface Banner {
  tone: 'amber' | 'info';
  title: string;
  text: string;
  /** Offers a one-tap "turn off noise simulation" when the rejection came from the demo switch. */
}

export interface Toast {
  id: number;
  tone: 'ok' | 'warn' | 'info';
  text: string;
}

/** A clear can be reversed only while the same register or draft is still on screen. */
interface MarkUndo {
  workbook: Workbook;
  draft?: AttendanceDraft;
  session: StoreSession | null;
  restore: () => void;
}

export interface Highlight {
  keys: Record<string, true>;
  tone: 'commit' | 'undo';
  nonce: number;
}

export interface RunOptions {
  /** From the recording; null for typed text and the browser recogniser. */
  signal: SignalLevel | null;
  confidence?: number | null;
  /** For an opted-in live microphone turn, listen again after the spoken preview ends. */
  onPromptEnd?: () => void;
}

/** True when the app is running inside another page's frame (hosted previews), where downloads and the mic are often blocked. */
function isEmbedded(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

const UNDO_LIMIT = 25;
const TIME_SAVED_KEY = 'shikshaflow.timeSaved.v1';

interface TimeSaved {
  date: string;
  seconds: number;
}

function loadTimeSaved(): TimeSaved {
  const today = toISODate(new Date());
  try {
    const v = JSON.parse(window.localStorage.getItem(TIME_SAVED_KEY) ?? 'null') as TimeSaved | null;
    if (v && v.date === today && typeof v.seconds === 'number') return v;
  } catch {
    /* fall through */
  }
  return { date: today, seconds: 0 };
}

/** "Roll 04 · Arjun Reddy" (or the first cell) for audit lines about a sheet row. */
function rowName(row: Record<string, unknown> | undefined, index: number): string {
  if (!row) return `Row ${index + 1}`;
  const name = String(row.Student_Name ?? '').trim();
  if (name) return row.Roll_No ? `Roll ${String(row.Roll_No)} · ${name}` : name;
  const first = Object.values(row).find((v) => v !== null && v !== '');
  return first !== undefined ? `Row ${index + 1} (${String(first)})` : `Row ${index + 1}`;
}

/** A class's register showing `date` from its dated history (blank if that day has no roll call yet). */
function loadClassForDay(label: string, date: string): Workbook | null {
  const wb = loadClassWorkbook(label);
  if (!wb) return null;
  return hydrateDay(wb, loadAttendanceHistory(label), date);
}

/** Publish the registers and their index together so a failed seed can be retried. */
function seedDemoClasses(keep: ClassMeta[] = []): ClassMeta[] | null {
  const changes: StorageChange[] = [];
  const stage = (key: string, value: unknown) => changes.push({
    key, before: window.localStorage.getItem(key), after: JSON.stringify(value),
  });
  try {
    const demo = DEMO_CLASSES.map(({ label, names }) => {
      const { workbook, history, reading } = buildDemoRegister(label, names);
      const rev = (loadClassWorkbook(label)?.rev ?? 0) + 1;
      stage(classWorkbookKey(label), { ...workbook, rev });
      stage(attHistoryKey(label), history);
      stage(readingKey(label), reading);
      return { label, fileName: workbook.fileName, createdAt: '2026-11-28T00:00:00.000Z' };
    });
    const metas = [...demo, ...keep.filter((c) => !demo.some((d) => d.label === c.label))];
    stage(KEYS.classList, metas);
    stage(KEYS.activeClass, metas[0].label);
    stage(KEYS.demoPending, false);
    return writeBatch(changes).kind === 'saved' ? metas : null;
  } catch {
    return null;
  }
}
const SYNC_LOG_LIMIT = 60;

function updateStoredList<T>(key: string, update: (current: T[]) => T[]) {
  const before = window.localStorage.getItem(key);
  let current: unknown;
  try {
    current = before === null ? [] : JSON.parse(before);
  } catch {
    current = [];
  }
  const items = update(Array.isArray(current) ? current as T[] : []);
  const change: StorageChange = { key, before, after: JSON.stringify(items) };
  return { items, change };
}

function planHasWrites(plan: Plan): boolean {
  return Boolean(plan.mutations.length || plan.structural?.length || plan.studentRemovals?.length || plan.smsDrafts.length);
}

/** Older undo entries have no register fingerprint. Check the cells they would revert. */
function undoValuesMatch(workbook: Workbook, record: UndoRecord): boolean {
  if (record.sheetSnapshots?.length || record.removedRows?.length) return false;
  return record.cells.every((cell) => {
    const row = workbook.sheets.find((sheet) => sheet.name === cell.sheet)?.rows[cell.rowIndex];
    return !!row && (row[cell.column] ?? null) === cell.newValue;
  });
}

/** Who is logged in, as the store sees it. Every data-changing action checks this. */
export interface StoreSession {
  name: string;
  role: 'teacher' | 'headteacher';
  /** Classes a teacher may change (ignored for headteachers, who may change any). */
  classes: string[];
}

/**
 * All application state and every action that can change it. The workbook is
 * only ever replaced by `confirmStaged` (an explicit Confirm), `undoLast`, an
 * upload, or a demo reset - there is no other write path.
 */
export function useShikshaStore() {
  // ── Multi-class bootstrap ──
  // On first load, migrate the legacy single-workbook into the class list
  // Storage was brought up to date by runMigrations() (main.tsx) before this runs.
  const [classList, setClassList] = useState<ClassMeta[]>(() => {
    const list = loadClassList();
    if (list.length > 0) return list;
    // First launch on this device: open straight into a ready demo class instead of an empty wizard.
    // After "Clear register" the device is not new, so it stays empty until someone loads data.
    // Against a real school server the classes come from the server, never from demo data.
    return !serverMode() && readJson(KEYS.demoPending) === true ? seedDemoClasses() ?? loadClassList() : [];
  });

  const [activeClassLabel, setActiveClassLabel] = useState<string>(() => {
    const saved = loadActiveClassLabel();
    return classList.find((c) => c.label === saved)?.label ?? classList[0]?.label ?? '';
  });

  const [workbook, setWorkbook] = useState<Workbook>(() => {
    // Try to load the active class workbook
    if (activeClassLabel) {
      // Open on today's roll call: yesterday's marks must never show (or be saved) as today's.
      const cw = loadClassForDay(activeClassLabel, toISODate(new Date()));
      if (cw) return cw;
    }
    return createDefaultWorkbook('');
  });
  /** Latest workbook, for permission checks inside callbacks that close over an older render. */
  const workbookRef = useRef(workbook);
  workbookRef.current = workbook;
  const [smsQueue, setSmsQueue] = useState<SmsItem[]>(loadSmsQueue);
  const [undoStack, setUndoStack] = useState<UndoRecord[]>(loadUndoStack);
  const [syncLog, setSyncLog] = useState<SyncRecord[]>(loadSyncLog);
  const savedLists = useRef(new WeakSet<object>());
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [staged, setStaged] = useState<StagedState | null>(null);
  /** Multi-grade: the same command's changes for the teacher's other classes, confirmed together. */
  const [extraStages, setExtraStages] = useState<{ label: string; staged: StagedState; workbook: Workbook }[]>([]);
  const [multiPreviewBase, setMultiPreviewBase] = useState<Workbook | null>(null);
  const [stagedAt, setStagedAt] = useState<Date>(() => new Date());
  const [pipelineTrace, setPipelineTrace] = useState<TraceStep[]>([]);
  /** Trace of the most recent turn, including ones that changed nothing (failures, questions, lookups). */
  const [lastTrace, setLastTrace] = useState<TraceStep[]>([]);
  /** Manual attendance taps, held as a draft until the teacher reviews and saves them. */
  const [attDraft, setAttDraft] = useState<AttendanceDraft | null>(null);
  /** Asked before leaving a class / date / user with unsaved attendance taps. */
  const [leavePrompt, setLeavePrompt] = useState<{ what: string; run: () => void } | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [busy, setBusy] = useState(false);
  const activeTurn = useRef<symbol | null>(null);
  const cancelTurn = useCallback(() => {
    activeTurn.current = null;
    setBusy(false);
  }, []);
  const [toast, setToast] = useState<(Toast & { markUndo?: MarkUndo }) | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [activeTab, setActiveTab] = useState<string>(() => workbook.sheets[0]?.name ?? SMS_TAB);
  const [attendanceDate, setAttendanceDate] = useState<string>(() => toISODate(new Date()));
  /** The open class's dated attendance as stored: by Student_ID. */
  const [dayHistory, setDayHistory] = useState<StoredHistory>(() => loadAttendanceHistory(activeClassLabel));
  /** The same history by name, for the students in the register now: what reports and the agent read. */
  const attendanceHistory = useMemo<AttendanceHistory>(() => historyByName(dayHistory, workbook), [dayHistory, workbook]);
  const [browserOnline, setBrowserOnline] = useState<boolean>(() => navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  /** The last write this browser refused (storage full or blocked); cleared when that key saves again. */
  const [storageProblem, setStorageProblem] = useState<WriteFailure | null>(null);
  const storageOk = storageProblem === null;
  useEffect(() => {
    const offFail = onWriteFailure((f) => setStorageProblem((p) => p ?? f));
    const offOk = onWriteSuccess((key) => setStorageProblem((p) => (p && p.key === key ? null : p)));
    return () => {
      offFail();
      offOk();
    };
  }, []);
  const [timeSaved, setTimeSaved] = useState<TimeSaved>(loadTimeSaved);
  /**
   * Who is using the phone. Every action that changes data checks it (see `may`), so a hidden
   * button is never the only thing standing between a teacher and another class's register.
   * The ref is what the checks read: it is updated synchronously in startSession, so no action can
   * run with the previous user's permissions (the old stale-scope bug).
   */
  const sessionRef = useRef<StoreSession | null>(null);
  const [session, setSession] = useState<StoreSession | null>(null);
  /** The classes the logged-in teacher may open (null = all, for headteachers). */
  const classScope = session && session.role === 'teacher' ? session.classes : null;
  /** Name of the logged-in staff member, stamped on every commit. */
  const actor = session?.name ?? '';
  const visibleClasses = useMemo(
    () => (classScope ? classList.filter((c) => classScope.includes(c.label)) : classList),
    [classList, classScope],
  );
  // Reading checks belong to a class; tagging the state with its label means a class switch
  // can never save one class's checks under another's key.
  const [reading, setReading] = useState<{ label: string; checks: ReadingCheck[] }>(() => ({
    label: activeClassLabel,
    checks: loadReadingChecks(activeClassLabel),
  }));
  useEffect(() => {
    if (reading.label !== activeClassLabel) setReading({ label: activeClassLabel, checks: loadReadingChecks(activeClassLabel) });
  }, [activeClassLabel, reading.label]);
  useEffect(() => {
    // Only a real change is written: every write of a class's reading checks queues an upload.
    if (JSON.stringify(loadReadingChecks(reading.label)) !== JSON.stringify(reading.checks)) saveReadingChecks(reading.label, reading.checks);
  }, [reading]);
  const addReadingCheck = useCallback(
    (check: ReadingCheck) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      logEvent('reading_check', `Reading check: ${check.student} - ${check.wpm} wpm, ${Math.round(check.accuracy * 100)}%`, {
        classLabel: activeClassLabel,
        details: [{ text: `Level ${check.level} · passage ${check.passageId}`, student: check.student }],
      });
      setReading((r) => (r.label === activeClassLabel ? { ...r, checks: [...r.checks, check] } : r));
    },
    [activeClassLabel],
  );
  useEffect(() => void save(TIME_SAVED_KEY, timeSaved), [timeSaved]);
  const addSaved = useCallback((delta: number) => {
    const today = toISODate(new Date());
    setTimeSaved((t) => ({ date: today, seconds: Math.max(0, (t.date === today ? t.seconds : 0) + delta) }));
  }, []);

  const online = settings.online && browserOnline;

  // ── Derived: the staged plan is always rebuilt from (intent + decisions, workbook) ──
  const plan: Plan | null = useMemo(
    () => (staged ? buildPlan(staged, workbook, { now: stagedAt, smsLang: settings.smsLang, enteredAt: new Date() }) : null),
    [staged, workbook, stagedAt, settings.smsLang],
  );
  const extraPlans = useMemo(
    () =>
      extraStages.map((e) => ({
        ...e,
        plan: buildPlan(e.staged, e.workbook, { now: stagedAt, smsLang: settings.smsLang, enteredAt: new Date() }),
      })),
    [extraStages, stagedAt, settings.smsLang],
  );
  const trace: TraceStep[] = useMemo(
    () => (plan ? [...pipelineTrace, ...describePlan(plan)] : pipelineTrace),
    [plan, pipelineTrace],
  );
  const pendingSync = useMemo(() => syncLog.filter((r) => !r.synced).length, [syncLog]);

  // ── Persistence ──
  /**
   * "Saved on this phone" is only said after the write really happened (it used to be shown
   * before, even on a full phone). Actions call announceSaved; the persistence effect below
   * reports the result of the write.
   */
  const savedNoteRef = useRef<{ what: string; spoken?: Spoken } | null>(null);
  const [saveTick, setSaveTick] = useState(0);
  const announceSaved = (what: string, spoken?: Spoken): void => {
    savedNoteRef.current = { what, spoken };
    setSaveTick((n) => n + 1);
  };
  const attendanceDateRef = useRef(attendanceDate);
  attendanceDateRef.current = attendanceDate;
  /**
   * Registers re-read from storage. Showing one must never write it back: that would ping-pong
   * between tabs, and a copy read while another tab was half-way through saving (register written,
   * history not yet) would overwrite that tab's attendance. A WeakSet, because two reloads can land
   * before React renders either.
   */
  const reloadedRef = useRef<WeakSet<Workbook>>(new WeakSet());
  /** The attendance column (class|date|marks) as of the last state this tab persisted or reloaded. */
  const lastDayRef = useRef<string | null>(null);
  /** Who was in each class's register when this tab last saved or loaded it (to notice who has left). */
  const rosterRef = useRef<Map<string, RosterStudent[]>>(new Map());
  const dayKey = (wb: Workbook, date: string): string => `${wb.classLabel}|${date}|${JSON.stringify(snapshotDay(wb))}`;

  /**
   * Re-reads the open class from storage. Used when another tab saved it (storage event) or when
   * this tab's save was refused because the stored register is newer (conflict). A pending voice
   * preview is rebuilt against the fresh register automatically (the plan is derived from it).
   * Returns true when what is on screen changed.
   */
  const reloadOpenClass = (): boolean => {
    const label = workbookRef.current.classLabel;
    if (!label) return false;
    const fresh = loadClassForDay(label, attendanceDateRef.current);
    if (!fresh) return false;
    setDayHistory(loadAttendanceHistory(label));
    const strip = (wb: Workbook): string => JSON.stringify({ ...wb, rev: 0 });
    if (strip(fresh) === strip(workbookRef.current)) return false;
    cancelTurn();
    reloadedRef.current.add(fresh);
    setWorkbook(fresh);
    return true;
  };

  useEffect(() => {
    if (reloadedRef.current.has(workbook)) {
      lastDayRef.current = dayKey(workbook, attendanceDate);
      if (workbook.classLabel) rosterRef.current.set(workbook.classLabel, rosterOf(workbook));
      return;
    }
    // Every student gets a permanent ID the first time their row is saved (voice add, manage
    // screen, upload, new row...). The state is updated first; the next run saves it.
    const withIds = ensureStudentIds(workbook);
    if (withIds !== workbook) {
      setWorkbook(withIds);
      return;
    }
    // A student taken out of the register keeps their days in the history; remember whose they
    // are. (An undo that brings the student back removes the note again.)
    if (workbook.classLabel) {
      const label = workbook.classLabel;
      let days: StoredHistory | null = null;
      const tracked = trackLeft(workbook, rosterRef.current.get(label), (key) => {
        days ??= loadAttendanceHistory(label);
        return Object.values(days).some((day) => !!day[key]);
      });
      if (tracked !== workbook) {
        setWorkbook(tracked);
        return;
      }
      rosterRef.current.set(label, rosterOf(workbook));
    }
    // One copy per class (the old duplicate `workbook.v1` mirror is gone: it doubled storage use).
    let ok = true;
    if (workbook.classLabel) {
      const result = saveClassWorkbook(workbook.classLabel, workbook);
      if (result === 'conflict') {
        // Another tab saved this class after this tab read it. Overwriting would silently undo
        // that tab's work, so nothing is written: show the newer register and say so.
        const label = workbook.classLabel;
        if (savedNoteRef.current?.spoken) speak('Another tab changed this class. Please review the latest register.', settingsRef.current.muted);
        savedNoteRef.current = null;
        reloadOpenClass();
        setUndoStack([]);
        showToast(`NOT saved: Class ${label} was changed in another tab or window. This screen now shows the latest register - check it and make your change again.`, 'warn');
        logEvent('tab_conflict', `A save to Class ${label} was refused: the register had been changed in another tab`, { classLabel: label });
        return;
      }
      ok = result !== 'failed';
    }

    // The register's status column is the view of `attendanceDate`; keep that day's history in step.
    // Read the stored history for THIS workbook's class so another class's days can never leak in.
    // Only when THIS tab's attendance column changed (a mark, a tap, a new student...): a marks or
    // meals edit must never rewrite the day from a view that may be older than storage.
    const day = dayKey(workbook, attendanceDate);
    const attendanceChanged = lastDayRef.current !== day;
    lastDayRef.current = day;
    if (workbook.classLabel && attendanceChanged) {
      const stored = loadAttendanceHistory(workbook.classLabel);
      const next = recordDay(stored, workbook, attendanceDate);
      if (JSON.stringify(next[attendanceDate] ?? null) !== JSON.stringify(stored[attendanceDate] ?? null)) {
        ok = saveAttendanceHistory(workbook.classLabel, next) && ok;
        setDayHistory(next);
      }
    }
    const note = savedNoteRef.current;
    if (note !== null) {
      savedNoteRef.current = null;
      if (ok) {
        showToast(`Saved on this phone: ${note.what}.`, 'ok');
        if (note.spoken) speak(note.spoken, settingsRef.current.muted);
      } else {
        const message = 'The register could not be saved on this phone. Download a backup.';
        showToast(message, 'warn');
        if (note.spoken) speak(message, settingsRef.current.muted);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workbook, attendanceDate, saveTick]);
  // Another tab changed something: take it, rather than overwriting it with this tab's older copy.
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      const label = workbookRef.current.classLabel;
      if (e.key === null) {
        setClassList(loadClassList());
        reloadOpenClass();
        return;
      }
      if (label && (e.key === classWorkbookKey(label) || e.key === attHistoryKey(label))) {
        if (e.key === classWorkbookKey(label) && !classChangedElsewhere(label)) return;
        if (reloadOpenClass()) showToast(`Class ${label} was updated in another tab. You are seeing the latest register.`, 'info');
        return;
      }
      if (e.key === KEYS.classList) setClassList(loadClassList());
      else if (e.key === KEYS.sms) takeSavedList(loadSmsQueue(), setSmsQueue);
      else if (e.key === KEYS.undo) takeSavedList(loadUndoStack(), setUndoStack);
      else if (e.key === KEYS.sync) takeSavedList(loadSyncLog(), setSyncLog);
      else if (e.key === KEYS.settings) setSettings(loadSettings());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function takeSavedList<T>(items: T[], setItems: (items: T[]) => void): void {
    savedLists.current.add(items);
    setItems(items);
  }
  useEffect(() => { if (!savedLists.current.has(smsQueue)) save(KEYS.sms, smsQueue); }, [smsQueue]);
  useEffect(() => { if (!savedLists.current.has(undoStack)) save(KEYS.undo, undoStack); }, [undoStack]);
  useEffect(() => { if (!savedLists.current.has(syncLog)) save(KEYS.sync, syncLog); }, [syncLog]);
  useEffect(() => void save(KEYS.settings, settings), [settings]);

  const showToast = useCallback((text: string, tone: Toast['tone'] = 'ok', markUndo?: MarkUndo) => {
    setToast({ id: Date.now() + Math.random(), tone, text, markUndo });
  }, []);

  /**
   * Permission check used at the start of every action that changes data.
   * - 'school': headteacher only (clear, demo data, upload, create / rename / delete classes, API keys)
   * - 'class':  the class being changed must be one of the teacher's (headteachers: any class)
   * Nobody logged in: nothing may change.
   */
  const may = useCallback(
    (need: 'school' | 'class', classLabel?: string): boolean => {
      const who = sessionRef.current;
      if (!who) {
        showToast('Log in first.', 'warn');
        return false;
      }
      if (who.role === 'headteacher') return true;
      if (need === 'school') {
        showToast('Only the headteacher can do that.', 'warn');
        logEvent('access_denied', 'Refused: headteacher-only action', { details: [{ text: `${who.name} (teacher)` }] });
        return false;
      }
      if (!classLabel || !who.classes.includes(classLabel)) {
        showToast(classLabel ? `Class ${classLabel} is not assigned to you.` : 'This register is not assigned to you.', 'warn');
        logEvent('access_denied', `Refused: Class ${classLabel || '(none)'} is not assigned`, { classLabel, details: [{ text: `${who.name} (teacher)` }] });
        return false;
      }
      return true;
    },
    [showToast],
  );

  /**
   * Log someone in. The ref changes before this returns, so the very next action (even one fired
   * in the same tick, before React re-renders) is checked against the new person, never the old.
   */
  const startSession = useCallback((next: StoreSession) => {
    const s: StoreSession = { name: next.name, role: next.role, classes: [...next.classes] };
    sessionRef.current = s;
    setSession(s);
  }, []);
  /** Log out: from now until the next startSession, nothing may change. */
  const endSession = useCallback(() => {
    cancelTurn();
    sessionRef.current = null;
    setSession(null);
  }, [cancelTurn]);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(null), toast.markUndo ? 8000 : 4200);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (storageProblem) {
      logEvent('storage_full', storageProblem.reason === 'full' ? 'Phone storage full: a change was not saved' : 'This browser blocked saving', {
        details: [{ text: storageProblem.key }],
      });
    }
  }, [storageProblem]);

  useEffect(() => {
    if (!highlight) return undefined;
    const id = window.setTimeout(() => setHighlight(null), 2800);
    return () => window.clearTimeout(id);
  }, [highlight]);

  // ── Connectivity + offline sync queue ──
  useEffect(() => {
    const up = (): void => setBrowserOnline(true);
    const down = (): void => setBrowserOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  // Real sync (school server mode). There used to be a 1.1-second timer here that marked every
  // change "synced" although nothing was uploaded anywhere. Now a change is marked as on the
  // server only when the server has accepted that class; without a server nothing is marked.
  const syncState = useServerSync();
  useEffect(() => setSyncing(syncState.busy), [syncState.busy]);
  useEffect(() => {
    const offPushed = onPushed((label) => setSyncLog((log) => log.map((r) => {
      const pending = r.pendingClasses ?? (r.classLabel ?? '').split(', ');
      if (r.synced || !pending.includes(label)) return r;
      const pendingClasses = pending.filter((entry) => entry !== label);
      return { ...r, pendingClasses, synced: pendingClasses.length === 0 };
    })));
    const offNotice = onSyncNotice((text, tone) => showToast(text, tone));
    const offRemote = onRemoteChange(() => {
      const list = loadClassList();
      setClassList(list);
      const active = workbookRef.current.classLabel;
      // Reading checks that came from another phone: show them, and never save over them.
      if (active) setReading({ label: active, checks: loadReadingChecks(active) });
      if (active && !list.some((c) => c.label === active)) {
        const next = list[0]?.label ?? '';
        replaceWorkbook(next ? loadClassForDay(next, toISODate(new Date())) ?? createDefaultWorkbook(next) : createDefaultWorkbook(''));
        setDayHistory(next ? loadAttendanceHistory(next) : asStored({}));
        setReading({ label: next, checks: next ? loadReadingChecks(next) : [] });
        setActiveClassLabel(next);
        saveActiveClassLabel(next);
        if (next) showToast(`Class ${active} is no longer on the school server for you. Showing Class ${next}.`, 'info');
      } else if (!active && list[0]) {
        const next = list[0].label;
        replaceWorkbook(loadClassForDay(next, toISODate(new Date())) ?? createDefaultWorkbook(next));
        setDayHistory(loadAttendanceHistory(next));
        setReading({ label: next, checks: loadReadingChecks(next) });
        setActiveClassLabel(next);
        saveActiveClassLabel(next);
      } else if (reloadOpenClass()) {
        showToast(`Class ${active} was updated from the school server.`, 'info');
      }
    });
    return () => {
      offPushed();
      offNotice();
      offRemote();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flash = useCallback((keys: string[], tone: Highlight['tone']) => {
    const map: Record<string, true> = {};
    for (const k of keys) map[k] = true;
    setHighlight({ keys: map, tone, nonce: Date.now() });
  }, []);

  const say = useCallback((text: string | Spoken, onEnd?: () => void) => speak(text, settings.muted, onEnd), [settings.muted]);
  /** The language of the teacher's last real command; control words ("confirm") don't change it. */
  const voiceLang = useRef<Lang>('en');

  // ── Settings ──
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    if (patch.muted) stopSpeaking();
    setSettings((s) => ({ ...s, ...patch }));
  }, []);

  // ── Human-in-the-loop commit ──
  const discardStaged = useCallback(
    (announce = true) => {
      cancelTurn();
      setStaged(null);
      setExtraStages([]);
      setMultiPreviewBase(null);
      setPipelineTrace([]);
      setBanner(null);
      stopSpeaking();
      if (announce) showToast('Discarded - the sheet was not changed.', 'info');
    },
    [showToast, cancelTurn],
  );

  const showSavedRegister = ({ workbook: saved, history }: { workbook: Workbook; history: StoredHistory }): void => {
    reloadedRef.current.add(saved);
    setWorkbook(saved);
    setDayHistory(history);
  };

  const reportRegisterConflict = (label: string): void => {
    discardStaged(false);
    reloadOpenClass();
    const message = `Class ${label} changed during review or its register is unavailable. Repeat the update to review the current register.`;
    setBanner({ tone: 'amber', title: 'Review the latest register', text: message });
    say(message);
  };

  const reportRegisterWriteFailure = (kind: Exclude<BatchResult['kind'], 'saved'>, action: 'save' | 'undo'): void => {
    const message = kind === 'conflict'
      ? 'The register or activity changed in another tab. Check the current register and try again.'
      : kind === 'partial'
        ? 'Storage stopped partway through the update. Check each class before trying again.'
        : `This phone could not ${action === 'save' ? 'save the update' : 'save the undo'}. Free space or allow browser storage, then try again.`;
    setBanner({ tone: 'amber', title: action === 'save' ? 'Update could not be saved' : 'Undo could not be saved', text: message });
    say(message);
  };

  const confirmStaged = (onPromptEnd?: () => void): void => {
    cancelTurn();
    if (!staged || !plan) {
      setBanner({ tone: 'info', title: 'Nothing to confirm', text: 'There is no pending change. Speak a command first.' });
      return;
    }
    const blockers = plan.blockers + extraPlans.reduce((n, e) => n + e.plan.blockers, 0) + (staged.question ? 1 : 0);
    if (blockers > 0) {
      setBanner({
        tone: 'amber',
        title: 'Not saved yet',
        text: `Resolve the ${blockers} highlighted item${blockers === 1 ? '' : 's'} in the card first.`,
      });
      const waiting = plan.blockers > 0 ? plan : extraPlans.find((e) => e.plan.blockers > 0)?.plan;
      if (staged.question) say([staged.question.prompt, ...(staged.question.options ?? []).map((o) => o.label)].join(' '), onPromptEnd);
      else if (waiting) say(spokenPlan(waiting, voiceLang.current), onPromptEnd);
      return;
    }
    // Every register this confirm writes - the open class and any other class in a multi-grade
    // command - must belong to the person confirming.
    if (!may('class', workbook.classLabel) || extraPlans.some((e) => !may('class', e.label))) return;
    const targets = [{ workbook, staged, plan }, ...extraPlans];
    const changed = targets.filter((item) => planHasWrites(item.plan));
    if (changed.length === 0) {
      const detail = describeUnchanged(plan);
      const message = detail
        ? `${detail} Nothing to write to the register.`
        : 'Nothing to write to the register for this command.';
      discardStaged(false);
      setBanner({ tone: 'info', title: 'Nothing to save', text: message });
      say(message, onPromptEnd);
      return;
    }
    const now = new Date();
    const commitId = uid('commit');
    const at = toTimestamp(now);
    const prepared: (typeof targets[number] & {
      label: string; saved: RegisterSnapshot; applied: ReturnType<typeof applyPlan>;
      roles: ReturnType<typeof inspectWorkbook>; seconds: number;
    })[] = [];
    for (const target of targets) {
      const label = target.workbook.classLabel;
      const saved = readRegisterSnapshot(label, attendanceDate);
      const reviewed = label === workbook.classLabel && extraPlans.length > 0 ? multiPreviewBase : target.workbook;
      if (!saved || !reviewed || registerStamp(saved.workbook) !== registerStamp(reviewed) ||
          registerStamp(saved.workbook) !== registerStamp(target.workbook)) {
        reportRegisterConflict(label);
        return;
      }
      const applied = applyPlan(saved.workbook, target.plan, commitId, now);
      if (applied.undo.cells.length < target.plan.mutations.length) {
        reportRegisterConflict(label);
        return;
      }
      const roles = inspectWorkbook(saved.workbook);
      prepared.push({
        ...target, label, saved, applied, roles,
        seconds: estimateSavedSeconds(target.plan, roles.attendance?.name ?? null, roles.mdm?.name ?? null, roles.marks?.name ?? null, roles.diary?.name ?? null),
      });
    }
    const sms: SmsItem[] = prepared.flatMap((entry) => entry.plan.smsDrafts.map((d) => ({
      id: uid('sms'), commitId, studentName: d.studentName, roll: d.roll, phone: d.phone,
      lang: d.lang, text: d.text, status: 'Queued' as const, createdAt: at,
    })));
    const labels = changed.map((entry) => entry.workbook.classLabel);
    const cells = prepared.reduce((sum, entry) => sum + entry.plan.mutations.length, 0);
    const seconds = prepared.reduce((sum, entry) => sum + entry.seconds, 0);
    const summary = labels.length > 1 ? `Classes ${labels.join(', ')} updated` : changed[0].plan.headline;
    const record: SyncRecord = {
      id: commitId, at, kind: 'commit', summary, cellCount: cells,
      synced: false, by: actor || undefined, classLabel: labels.join(', '), pendingClasses: labels,
    };
    try {
      const queue = updateStoredList<SmsItem>(KEYS.sms, (current) => [...sms, ...current]);
      const log = updateStoredList<SyncRecord>(KEYS.sync, (current) => [record, ...current].slice(0, SYNC_LOG_LIMIT));
      let savedUndo: UndoRecord[] = [];
      const batch = saveRegisterBatch(prepared.map((item) => ({ before: item.saved, after: item.applied.workbook })), attendanceDate, (result) => {
        const records = prepared.map((item, i) => ({
          ...item.applied.undo, date: attendanceDate, classLabel: item.label, registerStamp: registerStamp(result[i].workbook),
        }));
        const undo: UndoRecord = {
          ...records[0], summary, smsIds: sms.map((m) => m.id), savedSeconds: seconds,
          otherClasses: records.length > 1 ? records.slice(1).map((item) => ({ label: item.classLabel, undo: item })) : undefined,
        };
        const stack = updateStoredList<UndoRecord>(KEYS.undo, (current) => [...current, undo].slice(-UNDO_LIMIT));
        savedUndo = stack.items;
        return [queue.change, log.change, stack.change];
      });
      if (batch.result.kind !== 'saved') {
        reportRegisterWriteFailure(batch.result.kind, 'save');
        return;
      }
      showSavedRegister(batch.registers[0]);
      takeSavedList(queue.items, setSmsQueue);
      takeSavedList(savedUndo, setUndoStack);
      takeSavedList(log.items, setSyncLog);
    } catch {
      reportRegisterWriteFailure('failed', 'save');
      return;
    }
    for (const entry of prepared.filter((item) => planHasWrites(item.plan))) {
      logEvent('commit', entry.plan.headline, {
        classLabel: entry.label,
        details: [
          { text: `Said "${entry.staged.transcript}"` },
          ...(entry.plan.structural ?? []).map((c) => ({ text: c.label })),
          ...describePlanForAudit(entry.plan, entry.roles.attendance?.name ?? null, entry.roles.attendance?.cols.status ?? null),
        ],
      });
    }
    addSaved(seconds);
    setPipelineTrace([...trace.filter((t) => t.id !== 'stage'), { id: 'commit', label: 'Confirmed by teacher', detail: summary, status: 'ok' }]);
    setStaged(null);
    setExtraStages([]);
    setMultiPreviewBase(null);
    setBanner(null);
    flash(prepared[0].applied.changedKeys, 'commit');
    setActiveTab(plan.structural?.[0]?.sheet ?? plan.mutations[0]?.sheet ?? plan.studentRemovals?.[0]?.attendanceSheet ?? SMS_TAB);
    showToast(`Saved on this phone: ${summary}`, 'ok');
    say(phrase('savedOffline', voiceLang.current));
  };

  const undoLast = (): void => {
    cancelTurn();
    const record = [...undoStack].reverse().find((entry) => !entry.classLabel || entry.classLabel === workbook.classLabel);
    if (!record) {
      showToast('Nothing to undo.', 'info');
      return;
    }
    if (record.date && record.date !== attendanceDate) {
      const [y, m, d] = record.date.split('-').map(Number);
      showToast(`Open ${toDisplayDate(new Date(y, m - 1, d))} to undo that change.`, 'warn');
      return;
    }
    if (!may('class', workbook.classLabel) || (record.otherClasses ?? []).some((o) => !may('class', o.label))) return;
    const targets = [{ label: workbook.classLabel, undo: record }, ...(record.otherClasses ?? [])];
    const prepared: (typeof targets[number] & { saved: RegisterSnapshot; applied: ReturnType<typeof applyUndo> })[] = [];
    for (const target of targets) {
      const saved = readRegisterSnapshot(target.label, attendanceDate);
      const stamp = saved && registerStamp(saved.workbook);
      if (!saved || (target.undo.registerStamp && stamp !== target.undo.registerStamp) ||
          (target.label === workbook.classLabel && stamp !== registerStamp(workbook)) ||
          (!target.undo.registerStamp && (targets.length > 1 || !undoValuesMatch(saved.workbook, target.undo)))) {
        const message = `Check Class ${target.label} before making another correction. The register has changed since this undo was recorded.`;
        setBanner({ tone: 'amber', title: 'Undo could not be applied', text: message });
        say(message);
        return;
      }
      prepared.push({ ...target, saved, applied: applyUndo(saved.workbook, target.undo) });
    }
    const result = prepared[0].applied;
    const labels = prepared.map(({ label }) => label);
    try {
      const queue = updateStoredList<SmsItem>(KEYS.sms, (current) => current.filter((m) => !(record.smsIds.includes(m.id) && m.status === 'Queued')));
      const stack = updateStoredList<UndoRecord>(KEYS.undo, (current) => current.filter((entry) => entry.id !== record.id));
      if (stack.change.before === stack.change.after) {
        reportRegisterWriteFailure('conflict', 'undo');
        return;
      }
      const log = updateStoredList<SyncRecord>(KEYS.sync, (current) => {
        const undoEntry: SyncRecord = {
          id: uid('undo'), at: toTimestamp(new Date()), kind: 'undo', summary: `Undo: ${record.summary}`,
          cellCount: prepared.reduce((sum, item) => sum + item.undo.cells.length, 0),
          synced: false, classLabel: labels.join(', '), pendingClasses: labels,
        };
        return [undoEntry, ...current.filter((entry) => entry.id !== record.id || entry.synced)].slice(0, SYNC_LOG_LIMIT);
      });
      const batch = saveRegisterBatch(prepared.map((item) => ({ before: item.saved, after: item.applied.workbook })), attendanceDate,
        () => [queue.change, log.change, stack.change]);
      if (batch.result.kind !== 'saved') {
        reportRegisterWriteFailure(batch.result.kind, 'undo');
        return;
      }
      discardStaged(false);
      showSavedRegister(batch.registers[0]);
      takeSavedList(stack.items, setUndoStack);
      takeSavedList(queue.items, setSmsQueue);
      takeSavedList(log.items, setSyncLog);
    } catch {
      reportRegisterWriteFailure('failed', 'undo');
      return;
    }
    if (record.savedSeconds) addSaved(-record.savedSeconds);
    setPipelineTrace([]);
    flash(result.changedKeys, 'undo');
    const sheet = record.cells[0]?.sheet;
    if (sheet) setActiveTab(sheet);
    logEvent('undo', `Undid: ${record.summary}`, {
      classLabel: workbook.classLabel,
      details: [
        ...record.cells.map((c) => {
          const row = workbook.sheets.find((x) => x.name === c.sheet)?.rows[c.rowIndex];
          const student = row ? String(row.Student_Name ?? '').trim() || undefined : undefined;
          const now = row?.[c.column] ?? null;
          return {
            text: `[${c.sheet}] ${rowName(row, c.rowIndex)} · ${c.column.replace(/_/g, ' ')}: ${now === null || now === '' ? '(empty)' : String(now)} → ${c.oldValue === null || c.oldValue === '' ? '(empty)' : String(c.oldValue)}`,
            student,
            attendance: c.column === 'Status' && c.sheet === 'Attendance',
          };
        }),
        ...(record.removedRows ?? []).map((r) => ({ text: `Restored ${rowName(r.row, r.rowIndex)} in ${r.sheet}`, student: String(r.row.Student_Name ?? '') || undefined })),
        ...(record.otherClasses ?? []).map((o) => ({ text: `Also undone in Class ${o.label}` })),
      ],
    });
    showToast(`Undone: ${record.summary}.`, 'info');
    say(phrase('undone', voiceLang.current));
  };

  // ── Run the agent on a transcript ──
  const runAgent = async (rawTranscript: string, opts: RunOptions): Promise<void> => {
    const transcript = rawTranscript.trim();
    if (!transcript || activeTurn.current || !sessionRef.current) return;
    const signal = assessSignal(transcript, opts.signal, opts.confidence ?? null);
    if (!signal.ok) {
      setLastTrace([{ id: 'noise', label: 'Noise gate', detail: signal.detail, status: 'fail' }]);
      setBanner({ tone: 'amber', title: 'Please repeat your update', text: NOISE_MESSAGE });
      say(phrase('noisy', voiceLang.current));
      return;
    }
    const turn = Symbol();
    activeTurn.current = turn;
    setBusy(true);
    setBanner(null);
    if (!detectCommand(transcript)) voiceLang.current = detectLanguage(transcript);
    try {
      const segments = detectCommand(transcript) ? [] : splitByClass(transcript, visibleClasses.map((c) => c.label));
      if (segments.length >= 2) {
        await stageMultiClass(segments, transcript, opts, turn);
        return;
      }
      // Today is the register's default day; a day named in the command wins ("kal Ravi absent
      // tha" writes to yesterday). The screen follows, so the teacher sees which day the preview
      // changes; a pending preview for the old day is cleared with it.
      const saidDay = spokenChangeDay(transcript, new Date());
      const moveTo = saidDay && saidDay !== attendanceDate ? saidDay : null;
      const recorded = recordDay(dayHistory, workbook, attendanceDate);
      const turnWorkbook = moveTo ? hydrateDay(workbook, recorded, moveTo) : workbook;
      const turnStaged = moveTo ? null : staged;
      if (moveTo && dirtyRef.current > 0) {
        setBanner({ tone: 'amber', title: 'Finish the attendance draft first', text: 'Review or discard your attendance taps before updating a different date.' });
        return;
      }
      // One turn: the transcript is read together with the pending preview (if any) for this
      // class and register date, so a follow-up revises it instead of starting from nothing.
      const result = await runTurn({
        transcript,
        workbook: turnWorkbook,
        date: moveTo ?? attendanceDate,
        history: historyByName(recorded, turnWorkbook, true),
        staged: turnStaged,
        extraQuestion: extraPlans.find((e) => e.plan.ambiguities.length > 0),
        signal: opts.signal,
        confidence: opts.confidence ?? null,
        groqKey: effectiveGroqKey(),
        geminiKey: effectiveGeminiKey(),
        groqModel: settings.groqModel || DEFAULT_GROQ_MODEL,
        online,
        smsLang: settings.smsLang,
      });
      if (activeTurn.current !== turn) return;
      if (result.kind === 'noise') {
        if (!turnStaged) setPipelineTrace(result.trace);
        setBanner({ tone: 'amber', title: 'Audio rejected by the noise gate', text: NOISE_MESSAGE });
        say(phrase('noisy', voiceLang.current));
        return;
      }
      if (result.kind === 'command') {
        if (result.command === 'confirm') confirmStaged(opts.onPromptEnd);
        else if (result.command === 'undo') undoLast();
        else if (turnStaged) discardStaged();
        else showToast('Nothing to cancel.', 'info');
        return;
      }
      if (result.kind === 'extra-answer') {
        const extra = extraPlans.find((e) => e.label === result.label);
        if (!extra) return;
        setExtraStages((list) => list.map((e) => e.label === extra.label ? { ...e, staged: result.staged } : e));
        setLastTrace(result.trace);
        const revised = buildPlan(result.staged, extra.workbook, { now: stagedAt, smsLang: settings.smsLang });
        say(spokenPlan(revised, result.staged.intent.language), opts.onPromptEnd);
        return;
      }
      if (result.kind === 'answer') {
        // Read-only: the pending preview and the workbook are left exactly as they are.
        setLastTrace(result.trace);
        setBanner({ tone: 'info', title: result.answer.title, text: result.answer.text });
        say(`${result.answer.title}. ${result.answer.text}`);
        return;
      }
      if (result.kind === 'question') {
        setLastTrace(result.trace);
        setStaged(nextStaged(turnStaged, result));
        setBanner({
          tone: 'amber',
          title: 'One question before I change anything',
          text: `${result.prompt}${result.options.length > 0 ? ` ${result.options.map((o, i) => `${i + 1}. ${o}`).join('  ')}` : ''}${result.staged ? ' Your preview is unchanged.' : ''}`,
        });
        say([result.prompt, ...result.options].join(' '), result.staged ? opts.onPromptEnd : undefined);
        return;
      }
      if (result.kind === 'kept') {
        setLastTrace(result.trace);
        setBanner({ tone: 'amber', title: result.title, text: result.message });
        say(result.message);
        return;
      }
      if (result.kind === 'empty') {
        if (!turnStaged) setPipelineTrace(result.trace);
        setLastTrace(result.trace);
        setBanner({
          tone: 'info',
          title: 'Could not find a register update',
          text: result.notice ?? 'Try "Ravi Kumar absent, MDM 11" or "Maths marks: Sita 18".',
        });
        say(phrase('notUnderstood', voiceLang.current));
        return;
      }
      if (result.kind === 'reverted') {
        // A group still needs its main card to confirm edits to the other classes.
        setStaged(extraStages.length ? result.staged : null);
        setPipelineTrace(result.trace);
        setLastTrace(result.trace);
        const message = extraStages.length
          ? `${result.detail} The other classes are still in the preview.`
          : `${result.detail} The pending change has been removed.`;
        setBanner({ tone: 'info', title: 'Preview corrected', text: message });
        say(message);
        return;
      }
      if (result.kind === 'uptodate') {
        if (!turnStaged) setPipelineTrace(result.trace);
        setLastTrace(result.trace);
        const message = turnStaged ? `${result.detail} Your other preview is still pending.` : result.detail;
        setBanner({ tone: 'info', title: 'Saved value matches', text: message });
        say(message);
        return;
      }

      if (moveTo) selectAttendanceDate(moveTo);
      setPipelineTrace(result.trace);
      setLastTrace(result.trace);
      setStagedAt(result.at);
      setStaged(nextStaged(turnStaged, result));
      // A fresh command must not carry another class's part of an older multi-class preview with it.
      if (result.mode === 'new') setExtraStages([]);
      const firstSheet = result.plan.mutations[0]?.sheet;
      if (firstSheet) setActiveTab(firstSheet);
      voiceLang.current = result.staged.intent.language;
      say(spokenPlan(result.plan, result.staged.intent.language), opts.onPromptEnd);
    } finally {
      if (activeTurn.current === turn) cancelTurn();
    }
  };

  /** Multi-grade: plans each class's part of the command against that class's own register. */
  const stageMultiClass = async (segments: { label: string; text: string }[], originalTranscript: string, opts: RunOptions, turn: symbol): Promise<void> => {
    const staged: { label: string; staged: StagedState; workbook: Workbook }[] = [];
    // A question about two classes ("6A aur 3B mein kal kaun absent tha?") is answered for each;
    // it used to be dropped (SF-41).
    const answers: QueryAnswer[] = [];
    for (const seg of segments) {
      const day = spokenChangeDay(seg.text, new Date());
      if (day && day !== attendanceDate) {
        const message = `The update for Class ${seg.label} names ${day}. Select that register date or give each class separately.`;
        setBanner({ tone: 'amber', title: 'Check the date for these classes', text: message });
        say(message);
        return;
      }
      const wb = seg.label === activeClassLabel ? workbook : loadClassForDay(seg.label, attendanceDate);
      if (!wb) {
        setBanner({ tone: 'amber', title: `Could not open Class ${seg.label}`, text: 'Please check the class and repeat the update.' });
        return;
      }
      const result = await runPipeline({
        transcript: seg.text,
        originalTranscript,
        workbook: wb,
        signal: opts.signal,
        confidence: opts.confidence ?? null,
        groqKey: effectiveGroqKey(),
        geminiKey: effectiveGeminiKey(),
        groqModel: settings.groqModel || DEFAULT_GROQ_MODEL,
        online,
        context: { date: attendanceDate, today: toISODate(new Date()), pending: null, question: null, classSegment: seg.text },
      });
      if (activeTurn.current !== turn) return;
      if (result.kind === 'noise') {
        setBanner({ tone: 'amber', title: 'Audio rejected by the noise gate', text: NOISE_MESSAGE });
        say(phrase('noisy', voiceLang.current));
        return;
      }
      if (result.kind === 'query') {
        const history = historyByName(seg.label === activeClassLabel ? recordDay(dayHistory, workbook, attendanceDate) : loadAttendanceHistory(seg.label), wb, true);
        answers.push(answerRegisterQuery(result.query, history, wb, new Date()));
        continue;
      }
      if (result.kind !== 'staged') {
        const message = result.kind === 'unavailable' ? result.notice : result.kind === 'guidance' ? result.message : `Please repeat the update for Class ${seg.label}, or give one class at a time.`;
        setBanner({ tone: 'amber', title: 'Could not plan every class', text: message });
        say(message);
        return;
      }
      staged.push({
        label: seg.label,
        workbook: wb,
        staged: {
          id: uid('stage'),
          transcript: seg.text,
          intent: { ...result.intent, turn: undefined },
          source: result.source,
          notice: result.notice,
          resolutions: {},
          smsEdits: {},
          scope: { classLabel: seg.label, date: attendanceDate },
        },
      });
    }
    if (answers.length > 0 && staged.length === 0) {
      // Read-only: nothing is staged or changed.
      setBanner({
        tone: 'info',
        title: answers.length === 1 ? answers[0].title : `Answer for ${answers.length} classes`,
        text: answers.map((a) => `${a.title}. ${a.text}`).join(' '),
      });
      say(answers.map((a) => `${a.title}. ${a.text}`).join(' '));
      return;
    }
    if (answers.length > 0) {
      const message = 'Ask the register question and give the class update in separate turns.';
      setBanner({ tone: 'info', title: 'One turn for each task', text: message });
      say(message);
      return;
    }
    if (staged.length === 0) {
      setBanner({ tone: 'info', title: 'Samajh nahi aaya - could not find an update in that', text: 'Try “6A mein Ravi absent, 3B mein Aarav absent”.' });
      say(phrase('notUnderstood', voiceLang.current));
      return;
    }
    const primary = staged.find((s) => s.label === activeClassLabel) ?? staged[0];
    if (primary.label !== activeClassLabel) {
      if (dirtyRef.current > 0) {
        setBanner({ tone: 'amber', title: 'Finish the attendance draft first', text: 'Review or discard your attendance taps before switching classes.' });
        return;
      }
      switchClass(primary.label, attendanceDate);
    }
    const at = atDate(attendanceDate);
    setStagedAt(at);
    setStaged(primary.staged);
    setMultiPreviewBase(primary.workbook);
    setExtraStages(staged.filter((s) => s !== primary));
    setPipelineTrace([]);
    const lang = primary.staged.intent.language;
    voiceLang.current = lang;
    const parts = staged.map((s) => {
      const p = buildPlan(s.staged, s.workbook, { now: at, smsLang: settings.smsLang });
      const spoken = spokenPlan(p, lang);
      const cls = lang === 'hi' ? 'कक्षा' : lang === 'te' ? 'తరగతి' : 'Class';
      return { text: `${cls} ${s.label}. ${spoken.text}`, fallback: `Class ${s.label}. ${spoken.fallback}` };
    });
    say({ text: parts.map((p) => p.text).join(' '), lang, fallback: parts.map((p) => p.fallback).join(' ') }, opts.onPromptEnd);
  };

  /** Teacher decisions (name choice, auto-fix) for one of the multi-grade extra classes. */
  const applyExtraFix = useCallback((label: string, fix: PlanFix) => {
    setExtraStages((list) => list.map((e) => (e.label === label ? { ...e, staged: applyFix(e.staged, fix) } : e)));
  }, []);

  const applyPlanFix = useCallback((fix: PlanFix) => {
    setStaged((s) => (s ? applyFix(s, fix) : s));
  }, []);

  /** Tapped answer to a "which value?" question; null leaves the preview as it is. */
  const answerQuestion = useCallback((optionId: string | null) => {
    setStaged((st) => {
      if (!st?.question) return st;
      if (optionId === null || st.question.kind !== 'value' || st.question.value === undefined) return { ...st, question: null };
      return { ...st, intent: applyRevision(st.intent, optionId, st.question.value), question: null };
    });
    setBanner(null);
  }, []);

  const updateSmsEdit = useCallback((key: string, edit: SmsEdit) => {
    setStaged((s) => {
      if (!s) return s;
      const current = s.smsEdits[key] ?? {};
      // Switching language regenerates the template, so a hand-edited text is dropped with it.
      const merged: SmsEdit = edit.lang && edit.lang !== current.lang ? { ...current, ...edit, text: undefined } : { ...current, ...edit };
      return { ...s, smsEdits: { ...s.smsEdits, [key]: merged } };
    });
  }, []);

  // ── Workbook in / out ──
  const replaceWorkbook = useCallback((next: Workbook, preserveClassUndo = false) => {
    cancelTurn();
    setWorkbook(next);
    if (!preserveClassUndo) setUndoStack([]);
    else setUndoStack((records) => records.some((record) => !record.classLabel) ? records.filter((record) => !!record.classLabel) : records);
    setStaged(null);
    setExtraStages([]);
    setPipelineTrace([]);
    setBanner(null);
    setHighlight(null);
    setActiveTab(next.sheets[0]?.name ?? SMS_TAB);
  }, [cancelTurn]);

  const readWorkbookFile = useCallback(async (file: File): Promise<ParsedUpload | null> => {
    try {
      return await (await loadXlsx()).parseWorkbookFile(file);
    } catch (err) {
      showToast(`Could not read ${file.name}: ${err instanceof Error ? err.message : 'unknown error'}`, 'warn');
      return null;
    }
  }, [showToast]);

  const loadUploadedWorkbook = useCallback(
    (next: Workbook, opts?: { audit?: boolean }) => {
      // Opening a file can create or overwrite any class: headteacher only. Saving the edited
      // student list of the class that is open (audit: false) only needs that class.
      const own = opts?.audit === false && next.classLabel === workbookRef.current.classLabel;
      if (!(own ? may('class', next.classLabel) : may('school'))) return;
      replaceWorkbook(next);
      // Register in class list if new
      if (next.classLabel) {
        setClassList((list) => {
          const exists = list.some((c) => c.label === next.classLabel);
          if (exists) return list.map((c) => c.label === next.classLabel ? { ...c, fileName: next.fileName } : c);
          const meta: ClassMeta = { label: next.classLabel, fileName: next.fileName, createdAt: new Date().toISOString() };
          const updated = [...list, meta];
          saveClassList(updated);
          return updated;
        });
        setActiveClassLabel(next.classLabel);
        saveActiveClassLabel(next.classLabel);
        saveClassWorkbook(next.classLabel, next, { force: true });
      }
      // Never let the previous class's attendance history be saved under this class.
      setDayHistory(loadAttendanceHistory(next.classLabel));
      showToast(`Loaded ${next.fileName} - ${next.sheets.length} tab${next.sheets.length === 1 ? '' : 's'} inspected.`, 'ok');
      if (opts?.audit !== false) logEvent('upload', `Opened ${next.fileName}`, { classLabel: next.classLabel, details: next.sheets.map((sh) => ({ text: `${sh.name}: ${sh.rows.length} rows` })) });
    },
    [replaceWorkbook, showToast],
  );

  /** Students in a saved class (for the import dialog's "Replace Class 6A: 40 → 1 students?"). */
  const classStudentCount = useCallback((label: string): number | null => {
    const wb = label === workbookRef.current.classLabel ? workbookRef.current : loadClassWorkbook(label);
    if (!wb) return null;
    const att = inspectWorkbook(wb).attendance;
    const sheet = att ? wb.sheets.find((x) => x.name === att.name) : undefined;
    return sheet && att?.cols.name ? sheet.rows.filter((r) => String(r[att.cols.name!] ?? '').trim()).length : 0;
  }, []);

  /**
   * Opens an uploaded file as `targetLabel` (SF-11, SF-12):
   * - an existing class is backed up first (an .xlsx with its full history is downloaded);
   * - a ShikshaFlow export's Attendance_History tab is restored day by day;
   * - the file's own Status column is NOT saved as today's attendance: today's roll call is
   *   loaded from the history (blank if nobody has taken it yet).
   */
  const importWorkbook = useCallback(
    (parsed: ParsedUpload, targetLabel: string): boolean => {
      if (!may('school')) return false;
      const label = targetLabel.trim();
      if (!label) {
        showToast('Choose which class this file is for.', 'warn');
        return false;
      }
      const today = toISODate(new Date());
      const existing = label === workbookRef.current.classLabel ? workbookRef.current : loadClassWorkbook(label);
      const existingHistory = existing ? loadAttendanceHistory(label) : asStored({});
      if (existing) {
        try {
          const backupName = `Backup_Class_${label.replace(/\s+/g, '_')}_${today}.xlsx`;
          // SheetJS is loaded: it just read the uploaded file.
          const io = xlsxIfLoaded();
          if (!io) throw new Error('Excel support is not loaded');
          io.exportWorkbookXlsx(existing, [], { history: existingHistory, fileName: backupName });
          logEvent('export', `Backed up Class ${label} before replacing it`, { classLabel: label, details: [{ text: backupName }] });
        } catch {
          showToast('Could not download a backup of the current class, so it was not replaced.', 'warn');
          return false;
        }
      }
      // Identity: a student who is already in this class keeps their ID (and so their history) even
      // when the file is a plain register with no IDs; everyone else gets a new one.
      let next: Workbook = { ...parsed.workbook, classLabel: label };
      if (existing) next = adoptStudentIds(next, existing);
      next = withLeft(withLeft(ensureStudentIds(next), existing?.left), parsed.historyNames);
      const fromFile = parsed.history ? historyToIds(parsed.history, next) : null;
      if (fromFile) next = fromFile.workbook;
      const history = fromFile ? asStored({ ...existingHistory, ...fromFile.history }) : existingHistory;
      // Students of the replaced register who are not in the file keep their days, by name.
      if (existing) next = trackLeft(next, rosterOf(existing), (key) => Object.values(history).some((day) => !!day[key]));
      saveAttendanceHistory(label, history);
      const wb = hydrateDay(next, history, today);
      setAttendanceDate(today);
      loadUploadedWorkbook(wb);
      if (parsed.history) {
        const days = Object.keys(parsed.history).length;
        showToast(`Opened Class ${label}: ${days} day${days === 1 ? '' : 's'} of attendance restored.`, 'ok');
      }
      return true;
    },
    [may, showToast, loadUploadedWorkbook],
  );

  /** Loads the ready-made demo classes (6A with 40 students, 3B with 32) and opens 6A. */
  const loadDemoClasses = useCallback(() => {
    if (!may('school')) return;
    if (serverMode() && !serverInfo()?.demo) {
      // The demo would be uploaded over the school's real 6A / 3B registers.
      showToast('Demo data cannot be loaded on a school server. Use a demo deployment instead.', 'warn');
      return;
    }
    // The school's other classes stay; only a class with a demo class's name is replaced (the menu asks first).
    const metas = seedDemoClasses(loadClassList());
    if (!metas) {
      showToast('Demo classes could not be saved. Check browser storage and try again.', 'warn');
      return;
    }
    const first = metas[0].label;
    setClassList(metas);
    setActiveClassLabel(first);
    replaceWorkbook(loadClassForDay(first, toISODate(new Date())) ?? createDefaultWorkbook(first));
    setAttendanceDate(toISODate(new Date()));
    setDayHistory(loadAttendanceHistory(first));
    setReading({ label: first, checks: loadReadingChecks(first) });
    const demoNames = DEMO_CLASSES.map((c) => c.label).join(', ');
    showToast(`Demo classes loaded: ${demoNames}.`, 'ok');
    logEvent('demo_loaded', `Loaded demo classes ${demoNames}`);
  }, [replaceWorkbook, showToast]);

  const resetDemo = useCallback(() => {
    if (!may('school')) return;
    clearAll();
    replaceWorkbook(createDefaultWorkbook(''));
    setClassList([]);
    setActiveClassLabel('');
    setDayHistory(asStored({}));
    setReading({ label: '', checks: [] });
    setSmsQueue([]);
    setSyncLog([]);
    setSettings((s) => ({ ...DEFAULT_SETTINGS, groqModel: s.groqModel, muted: s.muted, micLang: s.micLang }));
    showToast('Register cleared. Set up your class using the wizard.', 'info');
    logEvent('register_cleared', 'Cleared all classes and records on this device');
  }, [replaceWorkbook, showToast]);

  /** Browsers do not report whether a download was allowed, so embedded previews get an honest hint instead of a success message. */
  const announceExport = useCallback(
    (fileName: string) => {
      if (isEmbedded()) {
        showToast(`Export requested: ${fileName}. If no file appears, this embedded preview is blocking downloads - run the app locally.`, 'info');
      } else {
        showToast(`Exported ${fileName}`, 'ok');
      }
      logEvent('export', `Exported ${fileName}`, { classLabel: workbook.classLabel });
    },
    [showToast, workbook.classLabel],
  );

  const exportXlsx = useCallback(() => {
    const history = workbook.classLabel ? loadAttendanceHistory(workbook.classLabel) : dayHistory;
    void loadXlsx()
      .then((io) => {
        // The export is also the backup: it carries the whole dated history, not just the day on screen.
        announceExport(io.exportWorkbookXlsx(workbook, smsQueue, { history }));
      })
      .catch(() => showToast('Export failed: Excel support could not be loaded. Check the connection and try again.', 'warn'));
  }, [workbook, smsQueue, showToast, announceExport, dayHistory]);

  const exportCsv = useCallback(
    (sheetName: string) => {
      void loadXlsx()
        .then((io) => {
          if (sheetName === SMS_TAB) {
            announceExport(io.exportSmsCsv(smsQueue, workbook));
            return;
          }
          const sheet = workbook.sheets.find((s) => s.name === sheetName);
          if (sheet) announceExport(io.exportSheetCsv(sheet, workbook));
        })
        .catch(() => showToast('Export failed in this browser.', 'warn'));
    },
    [workbook, smsQueue, showToast, announceExport],
  );

  // ── Class management ──
  const switchClass = useCallback((label: string, date = toISODate(new Date())) => {
    const who = sessionRef.current;
    if (!who) return;
    if (who.role === 'teacher' && !who.classes.includes(label)) {
      showToast(`Class ${label} is not assigned to you.`, 'warn');
      return;
    }
    const wb = loadClassForDay(label, date);
    if (!wb) { showToast(`Could not load Class ${label}.`, 'warn'); return; }
    reloadedRef.current.add(wb);
    replaceWorkbook(wb, true);
    setAttendanceDate(date);
    setActiveClassLabel(label);
    saveActiveClassLabel(label);
    setDayHistory(loadAttendanceHistory(label));
    // The SMS queue and unsynced log are kept: queued messages still need sending and commits still need syncing.
    showToast(`Switched to Class ${label}.`, 'ok');
  }, [replaceWorkbook, showToast]);

  const createClass = useCallback((label: string) => {
    if (!may('school')) return;
    const existing = classList.find((c) => c.label === label);
    if (existing) {
      if (label === activeClassLabel) showToast(`Class ${label} is already open.`, 'info');
      else switchClass(label);
      return;
    }
    const wb = createDefaultWorkbook(label, `Class_${label.replace(/\s+/g, '_')}_Register.xlsx`);
    const meta: ClassMeta = { label, fileName: wb.fileName, createdAt: new Date().toISOString() };
    saveClassWorkbook(label, wb, { force: true });
    const updated = [...classList, meta];
    saveClassList(updated);
    setClassList(updated);
    // Switch to the new class
    replaceWorkbook(wb);
    setAttendanceDate(toISODate(new Date()));
    setActiveClassLabel(label);
    saveActiveClassLabel(label);
    setDayHistory(asStored({}));
    showToast(`Created Class ${label}. Add students in the Manage panel.`, 'ok');
    logEvent('class_create', `Created Class ${label}`, { classLabel: label });
  }, [classList, activeClassLabel, switchClass, replaceWorkbook, showToast]);

  const renameClass = useCallback((oldLabel: string, newLabel: string) => {
    if (!may('school')) return;
    const wb = loadClassWorkbook(oldLabel) ?? (oldLabel === workbook.classLabel ? workbook : null);
    if (!wb) { showToast('Class not found.', 'warn'); return; }
    const renamed: Workbook = {
      ...wb,
      classLabel: newLabel,
      fileName: `Class_${newLabel.replace(/\s+/g, '_')}_Register.xlsx`,
    };
    saveClassWorkbook(newLabel, renamed, { force: true });
    classRenamed(oldLabel, newLabel);
    // deleteClassWorkbook also drops the old label's attendance history, so move it first.
    saveAttendanceHistory(newLabel, loadAttendanceHistory(oldLabel));
    saveReadingChecks(newLabel, loadReadingChecks(oldLabel));
    deleteClassWorkbook(oldLabel);
    setClassList((list) => {
      const updated = list.map((c) =>
        c.label === oldLabel ? { label: newLabel, fileName: renamed.fileName, createdAt: c.createdAt } : c,
      );
      saveClassList(updated);
      return updated;
    });
    if (oldLabel === activeClassLabel) {
      replaceWorkbook(renamed);
      setActiveClassLabel(newLabel);
      saveActiveClassLabel(newLabel);
    }
    showToast(`Renamed to Class ${newLabel}.`, 'ok');
    logEvent('class_rename', `Renamed Class ${oldLabel} to ${newLabel}`, { classLabel: newLabel });
  }, [workbook, activeClassLabel, replaceWorkbook, showToast]);

  const deleteClass = useCallback((label: string) => {
    if (!may('school')) return;
    logEvent('class_delete', `Deleted Class ${label}`, { classLabel: label });
    deleteClassWorkbook(label);
    classDeleted(label);
    setClassList((list) => {
      const updated = list.filter((c) => c.label !== label);
      saveClassList(updated);
      return updated;
    });
    if (label === activeClassLabel) {
      const remaining = classList.filter((c) => c.label !== label);
      if (remaining.length > 0) {
        const next = loadClassForDay(remaining[0].label, toISODate(new Date())) ?? createDefaultWorkbook(remaining[0].label);
        replaceWorkbook(next);
        setAttendanceDate(toISODate(new Date()));
        setDayHistory(loadAttendanceHistory(remaining[0].label));
        setActiveClassLabel(remaining[0].label);
        saveActiveClassLabel(remaining[0].label);
        showToast(`Class ${label} deleted. Switched to Class ${remaining[0].label}.`, 'info');
      } else {
        replaceWorkbook(createDefaultWorkbook(''));
        setDayHistory(asStored({}));
        setActiveClassLabel('');
        saveActiveClassLabel('');
        showToast(`Class ${label} deleted. Create a new class to get started.`, 'info');
      }
    } else {
      showToast(`Class ${label} deleted.`, 'info');
    }
  }, [classList, activeClassLabel, replaceWorkbook, showToast]);

  // ── Direct manual sheet editing ──
  /**
   * Carries renames into everything stored under the old name: reading checks and, with
   * `alsoRegister`, the name column of every tab. The manage screen already writes the new names
   * into the register itself. Dated attendance is stored by Student_ID and is not touched.
   */
  const renameStudents = useCallback(
    (renames: Rename[], opts: { alsoRegister?: boolean } = {}) => {
      const label = workbookRef.current.classLabel;
      if (!may('class', label)) return;
      const real = renames.filter((r) => r.from.trim() && r.to.trim() && r.from.trim() !== r.to.trim());
      if (real.length === 0) return;
      // The dated attendance is stored under each student's permanent ID, so it needs no change.
      const checks = renameInReadingChecks(loadReadingChecks(label), real);
      saveReadingChecks(label, checks);
      setReading({ label, checks });
      if (opts.alsoRegister) setWorkbook((wb) => renameInWorkbook(wb, real));
      // Undo records point at cells by old values; after a rename they are unsafe to replay.
      setUndoStack([]);
      logEvent('students_saved', `Renamed ${real.length} student${real.length === 1 ? '' : 's'} (history kept)`, {
        classLabel: label,
        details: real.map((r) => ({ text: `${r.from} → ${r.to}`, student: r.to })),
      });
    },
    [may],
  );

  const updateCell = useCallback(
    (sheetName: string, rowIndex: number, column: string, rawValue: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const trimmed = rawValue.trim();
      const newValue =
        trimmed === ''
          ? null
          : /^-?\d+(\.\d+)?$/.test(trimmed) && !/^0\d+$/.test(trimmed)
            ? Number(trimmed)
            : trimmed;
      const row = workbook.sheets.find((x) => x.name === sheetName)?.rows[rowIndex];
      const old = row?.[column] ?? null;
      // Editing a student's name in the attendance tab is a rename: it must keep their history.
      const att = inspectWorkbook(workbook).attendance;
      const isRename = att?.name === sheetName && att.cols.name === column && String(old ?? '').trim() !== '';
      if (isRename) {
        const to = String(newValue ?? '').trim();
        const from = String(old).trim();
        if (!to) {
          showToast('A student needs a name. To remove a student, use "Add or remove students".', 'warn');
          return;
        }
        const taken = workbook.sheets.find((x) => x.name === sheetName)?.rows.some((r, i) => i !== rowIndex && String(r[column] ?? '').trim().toLowerCase() === to.toLowerCase());
        if (taken) {
          showToast(`${to} is already in this class. Two students cannot share a name - add an initial or surname.`, 'warn');
          return;
        }
        if (from !== to) {
          renameStudents([{ from, to }], { alsoRegister: true });
          flash([`${sheetName}|${rowIndex}|${column}`], 'commit');
          return;
        }
      }
      if (String(old ?? '') !== String(newValue ?? '')) {
        logEvent('cell_edit', `Edited ${column.replace(/_/g, ' ')} in ${sheetName}`, {
          classLabel: workbook.classLabel,
          details: [
            {
              text: `${rowName(row, rowIndex)} · ${column.replace(/_/g, ' ')}: ${old === null || old === '' ? '(empty)' : String(old)} → ${newValue === null ? '(empty)' : String(newValue)}`,
              student: row ? String(row.Student_Name ?? '').trim() || undefined : undefined,
              attendance: sheetName === 'Attendance' && column === 'Status',
            },
          ],
        });
      }
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== sheetName) return s;
          return {
            ...s,
            rows: s.rows.map((r, idx) => (idx === rowIndex ? { ...r, [column]: newValue } : r)),
          };
        }),
      }));
      flash([`${sheetName}|${rowIndex}|${column}`], 'commit');
    },
    [flash, workbook],
  );

  const addSheetRow = useCallback(
    (sheetName: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const today = toTimestamp(new Date()).slice(0, 10);
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== sheetName) return s;
          const emptyRow: Record<string, string | number | null> = {};
          for (const col of s.columns) {
            if (col === 'Date') emptyRow[col] = today;
            else if (col === 'Class' && wb.classLabel) emptyRow[col] = wb.classLabel;
            else if (col === 'Roll_No') emptyRow[col] = String(s.rows.length + 1).padStart(2, '0');
            else if (col === 'Max_Marks') emptyRow[col] = 20;
            else emptyRow[col] = null;
          }
          return { ...s, rows: [...s.rows, emptyRow] };
        }),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Added new row to ${sheetName}.`, 'info');
      logEvent('row_add', `Added a row to ${sheetName}`, { classLabel: workbookRef.current.classLabel });
    },
    [showToast],
  );

  const deleteSheetRow = useCallback(
    (sheetName: string, rowIndex: number) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const row = workbook.sheets.find((x) => x.name === sheetName)?.rows[rowIndex];
      logEvent('row_delete', `Deleted a row from ${sheetName}`, {
        classLabel: workbook.classLabel,
        details: [
          {
            text: `${rowName(row, rowIndex)}: ${row ? Object.entries(row).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${k}=${String(v)}`).join(', ') : ''}`,
            student: row ? String(row.Student_Name ?? '').trim() || undefined : undefined,
          },
        ],
      });
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) =>
          s.name === sheetName ? { ...s, rows: s.rows.filter((_, idx) => idx !== rowIndex) } : s,
        ),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Removed row from ${sheetName}.`, 'info');
    },
    [showToast, workbook],
  );

  const selectAttendanceDate = useCallback(
    (date: string, opts?: { quiet?: boolean }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      cancelTurn();
      // A pending card was planned against the other day's register, so it can't be confirmed here.
      setStaged(null);
      setExtraStages([]);
      setAttendanceDate(date);
      setWorkbook((wb) => hydrateDay(wb, wb.classLabel ? loadAttendanceHistory(wb.classLabel) : dayHistory, date));
      if (!opts?.quiet) {
        const today = toISODate(new Date());
        const [y, m, d] = date.split('-').map(Number);
        showToast(date === today ? 'Back to today.' : `Viewing ${toDisplayDate(new Date(y, m - 1, d))}. Voice and taps now save to this date.`, 'info');
      }
    },
    [dayHistory, showToast, cancelTurn],
  );

  // Midnight rollover: if the app stays open past midnight (or the phone wakes up the next
  // morning) while showing "today", move to the new day with a blank roll call.
  const dayRef = useRef(toISODate(new Date()));
  /** Number of unsaved attendance taps for the class and date on screen. */
  const dirtyRef = useRef(0);
  useEffect(() => {
    const check = (): void => {
      const now = toISODate(new Date());
      if (now === dayRef.current) return;
      const previous = dayRef.current;
      if (attendanceDate !== previous) {
        // The teacher is filling in another date: nothing on screen needs to move.
        dayRef.current = now;
        return;
      }
      // An unsaved attendance draft keeps its day on screen; the teacher saves or discards it first.
      // The day is NOT marked as handled here: marking it before this check left the app on
      // yesterday for good once a draft had been open at midnight (SF-38). It is tried again on the
      // next tick, so the new day opens as soon as the draft is saved or discarded.
      if (dirtyRef.current > 0) return;
      dayRef.current = now;
      selectAttendanceDate(now, { quiet: true });
      showToast(`New day - fresh roll call for ${toDisplayDate(new Date())}.`, 'info');
    };
    const timer = window.setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [attendanceDate, selectAttendanceDate, showToast]);

  // Closing the tab, reloading or following a link with attendance taps not yet saved: the
  // browser asks first (SF-44). Inside the app the same draft is guarded by guardLeave below.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent): void => {
      if (dirtyRef.current === 0) return;
      e.preventDefault();
      // Older browsers need a value; they all show their own wording.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const syncMdmFromAttendance = useCallback((meals?: unknown) => {
    if (!may('class', workbookRef.current.classLabel)) return;
    const att = workbook.sheets.find((s) => s.name === 'Attendance');
    const presentCount = att
      ? att.rows.filter((r) => /^(present|p)$/i.test(String(r.Status ?? '').trim())).length
      : 0;
    // Called from a button (event argument) or with an explicit meal count from the attendance screen.
    const mealCount = typeof meals === 'number' && Number.isFinite(meals) && meals >= 0 ? Math.round(meals) : presentCount;

    setWorkbook((wb) => ({
      ...wb,
      sheets: wb.sheets.map((s) => {
        if (s.name !== 'MDM_Log') return s;
        const existingIdx = s.rows.findIndex((r) => normalizeDateCell(r.Date ?? null) === attendanceDate);
        const newRow = {
          Date: attendanceDate,
          Class: wb.classLabel || '',
          Total_Present: presentCount,
          MDM_Count: mealCount,
          Status: 'Submitted',
        };
        if (existingIdx >= 0) {
          return { ...s, rows: s.rows.map((r, i) => (i === existingIdx ? newRow : r)) };
        }
        return { ...s, rows: [...s.rows, newRow] };
      }),
    }));
    setUndoStack([]);
    setActiveTab('MDM_Log');
    showToast(`Meals saved for ${attendanceDate.split('-').reverse().join('-')}: ${mealCount}.`, 'ok');
    logEvent('mdm_sync', `MDM_Log for ${attendanceDate} set to ${mealCount} meals (${presentCount} present)`, { classLabel: workbook.classLabel });
  }, [workbook.sheets, attendanceDate, showToast]);

  const markAllPresent = useCallback(() => {
    if (!may('class', workbookRef.current.classLabel)) return;
    // The register as it stands now: the activity log records what each student was before this.
    const before = workbookRef.current;
    const now = toTimestamp(new Date());
    setWorkbook((wb) => ({
      ...wb,
      sheets: wb.sheets.map((s) =>
        s.name === 'Attendance'
          ? { ...s, rows: s.rows.map((r) => ({ ...r, Status: 'Present', Last_Updated: now })) }
          : s,
      ),
    }));
    showToast('All students marked Present.', 'ok');
    {
      const att = before.sheets.find((x) => x.name === 'Attendance');
      logEvent('mark_all_present', 'Marked every student Present', {
        classLabel: before.classLabel,
        details: (att?.rows ?? [])
          .filter((r) => String(r.Status ?? '') !== 'Present' && String(r.Student_Name ?? '').trim())
          .map((r) => ({ text: `${String(r.Student_Name)}: ${String(r.Status ?? '') || '(empty)'} → Present`, student: String(r.Student_Name), attendance: true })),
      });
    }
  }, [showToast]);

  const toggleAttendanceStatus = useCallback(
    (rowIndex: number, nextStatus: DayStatus) => {
      const wb = workbookRef.current;
      if (!may('class', wb.classLabel)) return;
      const now = toTimestamp(new Date());
      const att = inspectWorkbook(wb).attendance;
      const statusCol = att?.cols.status;
      if (!att || !statusCol) return;
      const updatedCol = att.cols.updated;
      const row = wb.sheets.find((s) => s.name === att.name)?.rows[rowIndex];
      if (!row || (nextStatus === '' && !classifyStatus(row[statusCol]))) return;
      const next = {
        ...wb,
        sheets: wb.sheets.map((s) =>
          s.name === att.name
            ? {
                ...s,
                rows: s.rows.map((r, idx) =>
                  idx === rowIndex ? { ...r, [statusCol]: nextStatus, ...(updatedCol ? { [updatedCol]: now } : {}) } : r,
                ),
              }
            : s,
        ),
      };
      setWorkbook(next);
      const key = `${att.name}|${rowIndex}|${statusCol}`;
      flash([key], 'commit');
      const student = String(row[att.cols.name ?? 'Student_Name'] ?? '').trim();
      const label = student || `Row ${rowIndex + 1}`;
      const before = String(row[statusCol] ?? '') || 'Unmarked';
      if (before !== nextStatus) {
        logEvent('attendance_tap', nextStatus ? `${label} marked ${nextStatus} by tap` : `Cleared attendance mark for ${label}`, {
          classLabel: wb.classLabel,
          details: [{ text: `${label}: ${before} → ${nextStatus || 'Unmarked'}`, student: student || undefined, attendance: true }],
        });
      }
      if (nextStatus === '') {
        showToast(`Mark cleared for ${label}.`, 'info', {
          workbook: next, session: sessionRef.current,
          restore: () => {
            if (workbookRef.current !== next || !may('class', wb.classLabel)) return;
            setWorkbook({ ...wb });
            flash([key], 'undo');
            logEvent('undo', `Restored attendance mark for ${label}`, {
              classLabel: wb.classLabel,
              details: [{ text: `${label}: Unmarked → ${before}`, student: student || undefined, attendance: true }],
            });
          },
        });
      }
    },
    [flash, may, showToast],
  );

  /** Marks every student who has no mark yet as Present. Students already marked Absent stay Absent. */
  const markRestPresent = useCallback(() => {
    if (!may('class', workbookRef.current.classLabel)) return;
    const att = inspectWorkbook(workbook).attendance;
    const statusCol = att?.cols.status;
    if (!att || !statusCol) return;
    const sheet = workbook.sheets.find((x) => x.name === att.name);
    const nameCol = att.cols.name ?? 'Student_Name';
    const updatedCol = att.cols.updated;
    const now = toTimestamp(new Date());
    const blank = (sheet?.rows ?? [])
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => String(r[nameCol] ?? '').trim() && !/^(p|present|a|ab|absent|leave|l)$/i.test(String(r[statusCol] ?? '').trim()));
    if (blank.length === 0) return;
    const idx = new Set(blank.map((b) => b.i));
    setWorkbook((wb) => ({
      ...wb,
      sheets: wb.sheets.map((s) =>
        s.name === att.name
          ? { ...s, rows: s.rows.map((r, i) => (idx.has(i) ? { ...r, [statusCol]: 'Present', ...(updatedCol ? { [updatedCol]: now } : {}) } : r)) }
          : s,
      ),
    }));
    flash(blank.map((b) => `${att.name}|${b.i}|${statusCol}`), 'commit');
    showToast(`${blank.length} student${blank.length === 1 ? '' : 's'} marked present.`, 'ok');
    logEvent('mark_all_present', `Marked the remaining ${blank.length} students Present`, {
      classLabel: workbook.classLabel,
      details: blank.map(({ r }) => ({ text: `${String(r[nameCol])}: (empty) → Present`, student: String(r[nameCol]), attendance: true })),
    });
  }, [flash, showToast, workbook]);

  // ── Manual attendance draft: taps are held here, reviewed, then saved once ──
  const draft = draftInScope(attDraft, workbook.classLabel, attendanceDate);
  const draftChanges = useMemo(() => (draft ? draftChangeCount(workbook, draft) : 0), [draft, workbook]);
  dirtyRef.current = draftChanges;

  const tapAttendance = useCallback(
    (rowIndex: number, status: DayStatus) => {
      const previous = draft ?? emptyDraft(workbook.classLabel, attendanceDate);
      const next = setDraftMark(workbook, previous, rowIndex, status);
      setAttDraft(next);
      if (status === '') {
        const name = previous.marks[rowIndex]?.name ?? next.marks[rowIndex]?.name;
        showToast(`Mark cleared for ${name ?? `row ${rowIndex + 1}`} in the draft.`, 'info', {
          workbook, draft: next, session: sessionRef.current,
          restore: () => setAttDraft((current) => current === next ? draft : current),
        });
      }
    },
    [workbook, attendanceDate, draft, showToast],
  );
  const draftRestPresent = useCallback(() => {
    setAttDraft((d) => draftMarkRest(workbook, draftInScope(d, workbook.classLabel, attendanceDate) ?? emptyDraft(workbook.classLabel, attendanceDate)));
  }, [workbook, attendanceDate]);
  const discardDraft = useCallback(() => setAttDraft(null), []);

  /** Writes a plan made outside the voice flow (attendance draft, meal count) through the same commit and Undo path. */
  const commitDirect = (plan: Plan, note: string): void => {
    if (!may('class', workbookRef.current.classLabel)) return;
    const now = new Date();
    const commitId = uid('commit');
    const result = applyPlan(workbook, plan, commitId, now);
    const roles = inspectWorkbook(workbook);
    const savedSeconds = estimateSavedSeconds(plan, roles.attendance?.name ?? null, roles.mdm?.name ?? null, roles.marks?.name ?? null, roles.diary?.name ?? null);
    addSaved(savedSeconds);
    logEvent('commit', plan.headline, {
      classLabel: workbook.classLabel,
      details: [{ text: note }, ...describePlanForAudit(plan, roles.attendance?.name ?? null, roles.attendance?.cols.status ?? null)],
    });
    setWorkbook(result.workbook);
    setUndoStack((st) => [...st, { ...result.undo, classLabel: workbook.classLabel, date: attendanceDate, smsIds: [], savedSeconds }].slice(-UNDO_LIMIT));
    setSyncLog((log) =>
      [{ id: commitId, at: toTimestamp(now), kind: 'commit' as const, summary: plan.headline, cellCount: plan.mutations.length, synced: false, by: actor || undefined, classLabel: workbook.classLabel || undefined }, ...log].slice(0, SYNC_LOG_LIMIT),
    );
    flash(result.changedKeys, 'commit');
  };

  /** Saves the reviewed attendance draft (and, if given, the meal count) in one go. */
  const saveAttendanceDraft = (meals: number | null): boolean => {
    if (!may('class', workbookRef.current.classLabel)) return false;
    if (!draft) return false;
    const plan = draftPlan(workbook, draft, atDate(attendanceDate), meals, new Date());
    setAttDraft(null);
    if (!plan) {
      showToast('Nothing to save - the register already matches.', 'info');
      return false;
    }
    commitDirect(plan, 'Attendance taken by tapping, reviewed and saved');
    announceSaved(plan.headline);
    return true;
  };

  /** Records the mid-day meal count for the day on screen. 0 is saved as a real value. */
  const saveMeals = (meals: number): boolean => {
    if (!may('class', workbookRef.current.classLabel)) return false;
    const plan = mealsPlan(workbook, meals, atDate(attendanceDate), settings.smsLang, new Date());
    if (plan.mutations.length === 0) {
      showToast(`Meals served is already ${meals} for this day.`, 'info');
      return false;
    }
    commitDirect({ ...plan, headline: `Meals served: ${meals}` }, 'Meal count entered by hand');
    announceSaved(`${meals} meals served`);
    return true;
  };

  /** Runs `run` now, or asks first when attendance taps are still unsaved. */
  const guardLeave = useCallback((what: string, run: () => void) => {
    if (dirtyRef.current > 0) setLeavePrompt({ what, run });
    else run();
  }, []);
  const confirmLeave = (): void => {
    const p = leavePrompt;
    setLeavePrompt(null);
    setAttDraft(null);
    dirtyRef.current = 0;
    p?.run();
  };
  const cancelLeave = useCallback(() => setLeavePrompt(null), []);

  /** Shared phone: nothing the previous user was doing may stay on screen for the next one. */
  const clearSession = useCallback(() => {
    setStaged(null);
    setExtraStages([]);
    setAttDraft(null);
    setLeavePrompt(null);
    setBanner(null);
    setPipelineTrace([]);
    setLastTrace([]);
    // The next person must not be able to undo (and be logged as undoing) the previous person's save.
    setUndoStack([]);
    stopSpeaking();
  }, []);

  const addSheet = useCallback(
    (rawName: string, columns: string[]) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const cleanName = rawName.trim().replace(/\s+/g, '_');
      if (!cleanName) return;
      if (workbook.sheets.some((s) => s.name.toLowerCase() === cleanName.toLowerCase())) {
        showToast(`Tab "${cleanName}" already exists.`, 'warn');
        return;
      }
      const cols = columns.length > 0 ? columns : ['Item', 'Notes'];
      setWorkbook((wb) => ({
        ...wb,
        sheets: [...wb.sheets, { name: cleanName, columns: cols, rows: [] }],
      }));
      setActiveTab(cleanName);
      showToast(`Added tab "${cleanName}".`, 'ok');
      logEvent('sheet_change', `Added tab "${cleanName}".`, { classLabel: workbook.classLabel });
    },
    [workbook.sheets, showToast],
  );

  const deleteSheet = useCallback(
    (sheetName: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      if (workbookRef.current.sheets.length <= 1) {
        showToast('Cannot delete the last remaining tab.', 'warn');
        return;
      }
      setWorkbook((wb) => {
        const remaining = wb.sheets.filter((s) => s.name !== sheetName);
        if (activeTab === sheetName && remaining[0]) setActiveTab(remaining[0].name);
        return { ...wb, sheets: remaining };
      });
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Deleted tab "${sheetName}".`, 'info');
      logEvent('sheet_change', `Deleted tab "${sheetName}".`, { classLabel: workbookRef.current.classLabel });
    },
    [activeTab, showToast],
  );

  const addColumnToSheet = useCallback(
    (sheetName: string, rawCol: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const col = rawCol.trim().replace(/\s+/g, '_');
      if (!col) return;
      const target = workbook.sheets.find((s) => s.name === sheetName);
      if (target?.columns.some((c) => c.toLowerCase() === col.toLowerCase())) {
        showToast(`Column "${col}" already exists in ${sheetName}.`, 'warn');
        return;
      }
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== sheetName) return s;
          return {
            ...s,
            columns: [...s.columns, col],
            rows: s.rows.map((r) => ({ ...r, [col]: null })),
          };
        }),
      }));
      showToast(`Added column "${col}" to ${sheetName}.`, 'ok');
      logEvent('sheet_change', `Added column "${col}" to ${sheetName}.`, { classLabel: workbook.classLabel });
    },
    [workbook.sheets, showToast],
  );

  const renameColumnInSheet = useCallback(
    (sheetName: string, oldCol: string, rawNewCol: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const sheet = workbookRef.current.sheets.find((x) => x.name === sheetName);
      if (sheet && coreColumns(sheet).includes(oldCol)) {
        showToast(`"${oldCol}" is needed by ${sheetName} and cannot be renamed.`, 'warn');
        return;
      }
      const newCol = rawNewCol.trim().replace(/\s+/g, '_');
      if (!newCol || newCol === oldCol) return;
      const target = workbook.sheets.find((s) => s.name === sheetName);
      if (target?.columns.some((c) => c.toLowerCase() === newCol.toLowerCase() && c !== oldCol)) {
        showToast(`Column "${newCol}" already exists in ${sheetName}.`, 'warn');
        return;
      }
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== sheetName) return s;
          return {
            ...s,
            columns: s.columns.map((c) => (c === oldCol ? newCol : c)),
            rows: s.rows.map((r) => {
              const next: Record<string, string | number | null> = {};
              for (const k of Object.keys(r)) {
                next[k === oldCol ? newCol : k] = r[k];
              }
              return next;
            }),
          };
        }),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Renamed "${oldCol}" to "${newCol}".`, 'ok');
      logEvent('sheet_change', `Renamed "${oldCol}" to "${newCol}".`, { classLabel: workbook.classLabel });
    },
    [workbook.sheets, showToast],
  );

  const removeColumnFromSheet = useCallback(
    (sheetName: string, col: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const target = workbookRef.current.sheets.find((x) => x.name === sheetName);
      if (target && coreColumns(target).includes(col)) {
        showToast(`"${col}" is needed by ${sheetName} and cannot be removed.`, 'warn');
        return;
      }
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== sheetName || s.columns.length <= 1) return s;
          return {
            ...s,
            columns: s.columns.filter((c) => c !== col),
            rows: s.rows.map((r) => {
              const copy = { ...r };
              delete copy[col];
              return copy;
            }),
          };
        }),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Removed column "${col}" from ${sheetName}.`, 'info');
      logEvent('sheet_change', `Removed column "${col}" from ${sheetName}.`, { classLabel: workbookRef.current.classLabel });
    },
    [showToast],
  );

  const updateMarksSchema = useCallback(
    (subjects: string[], maxMarks: number) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== 'Marks_PMR') return s;
          const newCols = ['Roll_No', 'Student_Name', ...subjects, 'Max_Marks'];
          const newRows = s.rows.map((r) => {
            const next: Record<string, string | number | null> = {
              Roll_No: r.Roll_No ?? null,
              Student_Name: r.Student_Name ?? null,
            };
            for (const sub of subjects) {
              next[sub] = r[sub] ?? null;
            }
            next.Max_Marks = maxMarks;
            return next;
          });
          return { ...s, columns: newCols, rows: newRows };
        }),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast('Subjects and max marks updated.', 'ok');
      logEvent('sheet_change', 'Subjects and max marks updated.', { classLabel: workbookRef.current.classLabel });
    },
    [showToast],
  );

  // ── SMS queue ──
  const addManualSms = useCallback(
    (item: Omit<SmsItem, 'id' | 'commitId' | 'status' | 'createdAt'>) => {
      const next: SmsItem = {
        ...item,
        id: uid('sms'),
        commitId: uid('manual'),
        status: 'Queued',
        createdAt: toTimestamp(new Date()),
      };
      setSmsQueue((q) => [next, ...q]);
      showToast(`Message draft ready for ${item.studentName}'s parent. Send it from your phone.`, 'ok');
      logEvent('sms_queued', `Queued an SMS for the parent of ${item.studentName}`, {
        classLabel: workbookRef.current.classLabel,
        details: [{ text: item.text, student: item.studentName }],
      });
    },
    [showToast],
  );
  // A tap on "Open in SMS app" is only "Opened": the app cannot see whether an SMS app came up or the
  // teacher pressed send. It becomes "Sent" when the teacher answers "Yes, sent" (SF-40).
  // In all three, no id = every message in the starting state (the "open all" link and its one question).
  const markSmsOpened = useCallback(
    (id?: string) => {
      const hit = smsQueue.filter((m) => m.status === 'Queued' && (id === undefined || m.id === id));
      if (hit.length === 0) return;
      setSmsQueue((q) => smsOpened(q, id));
      logEvent('sms_opened', hit.length === 1 ? `Opened the SMS app for the parent of ${hit[0].studentName} (not confirmed sent)` : `Opened the SMS app for ${hit.length} parents (not confirmed sent)`, {
        classLabel: workbook.classLabel,
        details: hit.map((m) => ({ text: `${m.phone}: ${m.text}`, student: m.studentName })),
      });
    },
    [smsQueue, workbook.classLabel],
  );
  const markSmsSent = useCallback(
    (id?: string) => {
      const hit = smsQueue.filter((m) => (id === undefined ? m.status === 'Opened' : m.id === id && m.status !== 'Sent'));
      if (hit.length === 0) return;
      setSmsQueue((q) => smsSent(q, id));
      if (id === undefined) showToast(`Marked ${hit.length} message${hit.length === 1 ? '' : 's'} as sent.`, 'ok');
      logEvent('sms_sent', hit.length === 1 ? `Teacher confirmed the SMS to the parent of ${hit[0].studentName} was sent` : `Teacher confirmed ${hit.length} SMS were sent`, {
        classLabel: workbook.classLabel,
        details: hit.map((m) => ({ text: `${m.phone}: ${m.text}`, student: m.studentName })),
      });
    },
    [smsQueue, workbook.classLabel, showToast],
  );
  const markSmsNotSent = useCallback((id?: string) => setSmsQueue((q) => smsNotSent(q, id)), []);
  const deleteSms = useCallback(
    (id: string) => {
      const m = smsQueue.find((x) => x.id === id);
      if (m) logEvent('sms_deleted', `Deleted an SMS for the parent of ${m.studentName}`, { classLabel: workbook.classLabel, details: [{ text: m.text, student: m.studentName }] });
      setSmsQueue((q) => q.filter((x) => x.id !== id));
    },
    [smsQueue, workbook.classLabel],
  );

  const markUndo = toast?.markUndo;
  const toastInScope = !markUndo || (markUndo.session === session && markUndo.workbook === workbook && (!markUndo.draft || markUndo.draft === draft));
  return {
    // state
    workbook,
    classList,
    activeClassLabel,
    attendanceDate,
    attendanceHistory,
    smsQueue,
    undoStack,
    syncLog,
    settings,
    staged,
    plan,
    trace,
    banner,
    busy,
    toast: toastInScope ? toast : null,
    undoToast: toastInScope ? markUndo?.restore : undefined,
    highlight,
    activeTab,
    online,
    browserOnline,
    syncing,
    pendingSync,
    storageOk,
    storageProblem,
    readingChecks: reading.label === activeClassLabel ? reading.checks : [],
    /** Speak a reply (respects mute), and the language the teacher last spoke in. */
    say,
    getTeacherLang: () => voiceLang.current,
    addReadingCheck,
    visibleClasses,
    session,
    startSession,
    endSession,
    actor,
    timeSavedSeconds: timeSaved.date === toISODate(new Date()) ? timeSaved.seconds : 0,
    // actions
    loadDemoClasses,
    renameStudents,
    importWorkbook,
    classStudentCount,
    runAgent,
    confirmStaged: () => confirmStaged(),
    discardStaged,
    undoLast,
    applyPlanFix,
    applyExtraFix,
    extraPlans,
    answerQuestion,
    lastTrace,
    updateSmsEdit,
    updateSettings,
    setActiveTab,
    setBanner,
    setToast,
    showToast,
    readWorkbookFile,
    loadUploadedWorkbook,
    resetDemo,
    exportXlsx,
    exportCsv,
    addManualSms,
    markSmsOpened,
    markSmsSent,
    markSmsNotSent,
    deleteSms,
    createClass,
    switchClass: (label: string) => guardLeave(`switch to Class ${label}`, () => switchClass(label)),
    renameClass,
    deleteClass,
    updateCell,
    addSheetRow,
    deleteSheetRow,
    markAllPresent,
    markRestPresent,
    selectAttendanceDate: (date: string, opts?: { quiet?: boolean }) => guardLeave('change the date', () => selectAttendanceDate(date, opts)),
    draft,
    draftChanges,
    tapAttendance,
    draftRestPresent,
    discardDraft,
    saveAttendanceDraft,
    saveMeals,
    guardLeave,
    leavePrompt,
    confirmLeave,
    cancelLeave,
    clearSession,
    syncMdmFromAttendance,
    toggleAttendanceStatus,
    addSheet,
    deleteSheet,
    addColumnToSheet,
    renameColumnInSheet,
    removeColumnFromSheet,
    updateMarksSchema,
  };
}

export type ShikshaStore = ReturnType<typeof useShikshaStore>;
