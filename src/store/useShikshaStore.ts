import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  NOISE_MESSAGE,
  applyFix,
  applyPlan,
  applyUndo,
  buildPlan,
  describePlan,
  detectCommand,
  splitByClass,
  detectLanguage,
  inspectWorkbook,
  coreColumns,
  resolveSpokenReply,
  runPipeline,
  type Plan,
  type PlanFix,
  type SmsDraft,
  type SmsEdit,
  type StagedState,
  type TraceStep,
} from '../agent';
import { applyRevision } from '../agent/followUp';
import { answerRegisterQuery, type QueryAnswer } from '../agent/query';
import { nextStaged, runTurn } from '../agent/turn';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import { DEMO_CLASSES, buildDemoHistory, buildDemoReading, buildDemoWorkbook } from '../data/demoClasses';
import type { ReadingCheck } from '../lib/reading';
import { smsNotSent, smsOpened, smsSent } from '../lib/smsQueue';
import { estimateSavedSeconds } from '../lib/timeSaved';
import { describePlanForAudit, logEvent, type AuditDetail } from '../lib/audit';
import { normalizeDateCell, toDisplayDate, toISODate, toTimestamp, uid } from '../lib/dates';
import { atDate, hydrateDay, recordDay, snapshotDay } from '../lib/dayAttendance';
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
  saveReadingChecks,
} from './storage';
import { isFirstLaunch } from './migrations';
import type { SignalLevel } from '../voice/signal';
import { serverInfo, serverMode } from '../lib/schoolServer';
import { classDeleted, classRenamed, onPushed, onRemoteChange, onSyncNotice, useServerSync } from '../lib/serverSync';
import { ensureStudentIds, renameInReadingChecks, renameInWorkbook, type Rename } from '../lib/students';
import { adoptStudentIds, asStored, historyByName, historyToIds, rosterOf, trackLeft, withLeft, type RosterStudent } from '../lib/studentHistory';
import { onWriteFailure, onWriteSuccess, type WriteFailure } from '../lib/persist';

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

export interface Highlight {
  keys: Record<string, true>;
  tone: 'commit' | 'undo';
  nonce: number;
}

export interface RunOptions {
  /** From the recording; null for typed text and the browser recogniser. */
  signal: SignalLevel | null;
  confidence?: number | null;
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

/** Saves a class's attendance marks under `date` - used for classes that aren't on screen (multi-grade). */
function recordDayFor(label: string, wb: Workbook, date: string): void {
  saveAttendanceHistory(label, recordDay(loadAttendanceHistory(label), wb, date));
}

/** A class's register showing `date` from its dated history (blank if that day has no roll call yet). */
function loadClassForDay(label: string, date: string): Workbook | null {
  const wb = loadClassWorkbook(label);
  if (!wb) return null;
  return hydrateDay(wb, loadAttendanceHistory(label), date);
}

/** Writes the ready-made demo classes (6A, 3B) to storage and makes 6A active. */
/**
 * Writes the demo classes. Classes with other names (`keep`) stay in the class list untouched;
 * a class that has a demo class's name is replaced by the demo one.
 */
function seedDemoClasses(keep: ClassMeta[] = []): ClassMeta[] {
  const now = new Date();
  const demoLabels = new Set(DEMO_CLASSES.map((c) => c.label));
  const demo = DEMO_CLASSES.map(({ label, names }) => {
    const wb = ensureStudentIds(buildDemoWorkbook(label, names, now));
    saveClassWorkbook(label, wb, { force: true });
    saveAttendanceHistory(label, historyToIds(buildDemoHistory(label, names, now), wb).history);
    saveReadingChecks(label, buildDemoReading(label, now));
    return { label, fileName: wb.fileName, createdAt: now.toISOString() };
  });
  const metas = [...demo, ...keep.filter((c) => !demoLabels.has(c.label))];
  saveClassList(metas);
  saveActiveClassLabel(metas[0].label);
  return metas;
}
const SYNC_LOG_LIMIT = 60;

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
    return isFirstLaunch() && (!serverMode() || serverInfo()?.demo) ? seedDemoClasses() : [];
  });

  const [activeClassLabel, setActiveClassLabel] = useState<string>(() => {
    return loadActiveClassLabel() ?? classList[0]?.label ?? '';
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
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [staged, setStaged] = useState<StagedState | null>(null);
  /** Multi-grade: the same command's changes for the teacher's other classes, confirmed together. */
  const [extraStages, setExtraStages] = useState<{ label: string; staged: StagedState; workbook: Workbook }[]>([]);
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
  const [toast, setToast] = useState<Toast | null>(null);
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
        label: e.label,
        staged: e.staged,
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
  const savedNoteRef = useRef<string | null>(null);
  const [saveTick, setSaveTick] = useState(0);
  const announceSaved = (what: string): void => {
    savedNoteRef.current = what;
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
      if (ok) showToast(`Saved on this phone: ${note}.`, 'ok');
      else showToast(`NOT saved - this phone's storage is full. Download a backup, then free some space.`, 'warn');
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
      else if (e.key === KEYS.sms) setSmsQueue(loadSmsQueue());
      else if (e.key === KEYS.undo) setUndoStack(loadUndoStack());
      else if (e.key === KEYS.sync) setSyncLog(loadSyncLog());
      else if (e.key === KEYS.settings) setSettings(loadSettings());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => void save(KEYS.sms, smsQueue), [smsQueue]);
  useEffect(() => void save(KEYS.undo, undoStack), [undoStack]);
  useEffect(() => void save(KEYS.sync, syncLog), [syncLog]);
  useEffect(() => void save(KEYS.settings, settings), [settings]);

  const showToast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    setToast({ id: Date.now() + Math.random(), tone, text });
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
    sessionRef.current = null;
    setSession(null);
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(null), 4200);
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
    const offPushed = onPushed((label) =>
      setSyncLog((log) => (log.some((r) => !r.synced && r.classLabel === label) ? log.map((r) => (!r.synced && r.classLabel === label ? { ...r, synced: true } : r)) : log)),
    );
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
        setActiveClassLabel(next);
        saveActiveClassLabel(next);
        if (next) showToast(`Class ${active} is no longer on the school server for you. Showing Class ${next}.`, 'info');
      } else if (!active && list[0]) {
        const next = list[0].label;
        replaceWorkbook(loadClassForDay(next, toISODate(new Date())) ?? createDefaultWorkbook(next));
        setDayHistory(loadAttendanceHistory(next));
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

  const say = useCallback((text: string | Spoken) => speak(text, settings.muted), [settings.muted]);
  /** The language of the teacher's last real command; control words ("confirm") don't change it. */
  const voiceLang = useRef<Lang>('en');

  // ── Settings ──
  const updateSettings = useCallback((input: Partial<Settings>) => {
    let patch = input;
    if (patch.muted) stopSpeaking();
    let keyChanges = (['sarvamKey', 'geminiKey', 'groqKey'] as const).filter((k) => k in patch && patch[k] !== settingsRef.current[k]);
    // API keys are school-wide and billed to the school: only the headteacher may change them.
    // Other settings (mute, language, ...) stay personal and are kept.
    if (keyChanges.length > 0 && !may('school')) {
      patch = { ...patch };
      for (const k of keyChanges) delete patch[k];
      keyChanges = [];
    }
    if (keyChanges.length > 0) {
      logEvent('settings', 'Changed API keys', {
        details: keyChanges.map((k) => ({ text: `${k === 'sarvamKey' ? 'Sarvam' : k === 'geminiKey' ? 'Gemini' : 'Groq'} key ${patch[k] ? 'set' : 'removed'}` })),
      });
    }
    setSettings((s) => ({ ...s, ...patch }));
  }, [may]);

  // ── Human-in-the-loop commit ──
  const discardStaged = useCallback(
    (announce = true) => {
      setStaged(null);
      setExtraStages([]);
      setPipelineTrace([]);
      setBanner(null);
      stopSpeaking();
      if (announce) showToast('Discarded - the sheet was not changed.', 'info');
    },
    [showToast],
  );

  const confirmStaged = (): void => {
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
      say(phrase('resolveFirst', voiceLang.current));
      return;
    }
    // Every register this confirm writes - the open class and any other class in a multi-grade
    // command - must belong to the person confirming.
    if (!may('class', workbook.classLabel) || extraPlans.some((e) => !may('class', e.label))) return;
    const removals = plan.studentRemovals ?? [];
    const extrasChange = extraPlans.some((e) => e.plan.mutations.length + e.plan.smsDrafts.length + (e.plan.studentRemovals?.length ?? 0) > 0);
    if (plan.mutations.length === 0 && !plan.structural?.length && plan.smsDrafts.length === 0 && removals.length === 0 && !extrasChange) {
      discardStaged(false);
      return;
    }
    const now = new Date();
    const commitId = uid('commit');
    const result = applyPlan(workbook, plan, commitId, now);
    const createdAt = toTimestamp(now);
    // Multi-grade: write the other classes' registers straight to storage, keeping their undo records.
    const otherClasses: { label: string; undo: UndoRecord }[] = [];
    const extraDrafts: SmsDraft[] = [];
    let extraSeconds = 0;
    let extraCells = 0;
    for (const e of extraPlans) {
      const base = loadClassForDay(e.label, attendanceDate) ?? extraStages.find((x) => x.label === e.label)!.workbook;
      const res = applyPlan(base, e.plan, commitId, now);
      // A student added by this command needs their ID before the day is stored under it.
      const saved = ensureStudentIds(res.workbook);
      saveClassWorkbook(e.label, saved);
      recordDayFor(e.label, saved, attendanceDate);
      otherClasses.push({ label: e.label, undo: { ...res.undo, date: attendanceDate } });
      extraDrafts.push(...e.plan.smsDrafts);
      extraCells += e.plan.mutations.length;
      const r = inspectWorkbook(base);
      extraSeconds += estimateSavedSeconds(e.plan, r.attendance?.name ?? null, r.mdm?.name ?? null, r.marks?.name ?? null, r.diary?.name ?? null);
    }
    const sms: SmsItem[] = [...plan.smsDrafts, ...extraDrafts].map((d) => ({
      id: uid('sms'),
      commitId,
      studentName: d.studentName,
      roll: d.roll,
      phone: d.phone,
      lang: d.lang,
      text: d.text,
      status: 'Queued',
      createdAt,
    }));
    const roles = inspectWorkbook(workbook);
    const savedSeconds =
      estimateSavedSeconds(plan, roles.attendance?.name ?? null, roles.mdm?.name ?? null, roles.marks?.name ?? null, roles.diary?.name ?? null) +
      extraSeconds;
    addSaved(savedSeconds);
    const undo: UndoRecord = {
      ...result.undo,
      date: attendanceDate,
      smsIds: sms.map((m) => m.id),
      savedSeconds,
      otherClasses: otherClasses.length > 0 ? otherClasses : undefined,
    };
    const record: SyncRecord = {
      id: commitId,
      at: createdAt,
      kind: 'commit',
      summary: plan.headline,
      cellCount: plan.mutations.length + extraCells,
      synced: false,
      by: actor || undefined,
      classLabel: [workbook.classLabel, ...otherClasses.map((o) => o.label)].filter(Boolean).join(', ') || undefined,
    };

    {
      const roles = inspectWorkbook(workbook);
      const details: AuditDetail[] = [
        { text: `Said: “${staged.transcript}”` },
        ...(plan.structural ?? []).map((c) => ({ text: c.label })),
        ...describePlanForAudit(plan, roles.attendance?.name ?? null, roles.attendance?.cols.status ?? null),
      ];
      logEvent('commit', plan.headline, { classLabel: workbook.classLabel, details });
      for (const e of extraPlans) {
        const base = extraStages.find((x) => x.label === e.label)!.workbook;
        const r = inspectWorkbook(base);
        logEvent('commit', `${e.plan.headline} (multi-grade)`, {
          classLabel: e.label,
          details: [{ text: `Said: “${e.staged.transcript}”` }, ...describePlanForAudit(e.plan, r.attendance?.name ?? null, r.attendance?.cols.status ?? null)],
        });
      }
    }
    setWorkbook(result.workbook);
    setExtraStages([]);
    setSmsQueue((q) => [...sms, ...q]);
    setUndoStack((s) => [...s, undo].slice(-UNDO_LIMIT));
    setSyncLog((log) => [record, ...log].slice(0, SYNC_LOG_LIMIT));
    setPipelineTrace([
      ...trace.filter((t) => t.id !== 'stage'),
      {
        id: 'commit',
        label: 'Committed by teacher',
        detail: `${plan.headline} · saved on this phone · undo available`,
        status: 'ok',
      },
    ]);
    setStaged(null);
    setBanner(null);
    flash(result.changedKeys, 'commit');
    setActiveTab(plan.structural?.[0]?.sheet ?? plan.mutations[0]?.sheet ?? removals[0]?.attendanceSheet ?? SMS_TAB);

    const cells = plan.mutations.length + extraCells;
    const what = [
      otherClasses.length > 0 ? `${otherClasses.length + 1} classes` : '',
      removals.length > 0 ? `${removals.length} student${removals.length === 1 ? '' : 's'} removed` : '',
      cells > 0 ? `${cells} cell${cells === 1 ? '' : 's'} updated` : '',
      sms.length > 0 ? `${sms.length} parent message draft${sms.length === 1 ? '' : 's'} ready to send` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    announceSaved(what);
    say(phrase(online ? 'saved' : 'savedOffline', voiceLang.current));
  };

  const undoLast = (): void => {
    const record = undoStack[undoStack.length - 1];
    if (!record) {
      showToast('Nothing to undo.', 'info');
      return;
    }
    // Undo replays cell changes on the register; on another day's register it would overwrite that day.
    if (record.date && record.date !== attendanceDate) {
      const [y, m, d] = record.date.split('-').map(Number);
      showToast(`That change was saved to ${toDisplayDate(new Date(y, m - 1, d))}. Open that date to undo it.`, 'warn');
      return;
    }
    if (!may('class', workbook.classLabel) || (record.otherClasses ?? []).some((o) => !may('class', o.label))) return;
    const result = applyUndo(workbook, record);
    setWorkbook(result.workbook);
    for (const other of record.otherClasses ?? []) {
      const day = other.undo.date ?? attendanceDate;
      const wb = loadClassForDay(other.label, day);
      if (!wb) continue;
      const reverted = applyUndo(wb, other.undo).workbook;
      saveClassWorkbook(other.label, reverted);
      recordDayFor(other.label, reverted, day);
    }
    if (record.savedSeconds) addSaved(-record.savedSeconds);
    setUndoStack((s) => s.slice(0, -1));
    // Messages already handed to the phone's SMS app cannot be recalled, so only queued ones are removed.
    setSmsQueue((q) => q.filter((m) => !(record.smsIds.includes(m.id) && m.status === 'Queued')));
    setSyncLog((log) => {
      const original = log.find((r) => r.id === record.id);
      if (original && !original.synced) return log.filter((r) => r.id !== record.id);
      const entry: SyncRecord = {
        id: uid('undo'),
        at: toTimestamp(new Date()),
        kind: 'undo',
        summary: `Undo: ${record.summary}`,
        cellCount: record.cells.length,
        synced: false,
      };
      return [entry, ...log].slice(0, SYNC_LOG_LIMIT);
    });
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
    if (!transcript || busy) return;
    setBusy(true);
    setBanner(null);
    if (!detectCommand(transcript)) voiceLang.current = detectLanguage(transcript);
    try {
      const segments = detectCommand(transcript) ? [] : splitByClass(transcript, visibleClasses.map((c) => c.label));
      if (segments.length >= 2) {
        await stageMultiClass(segments, opts);
        return;
      }
      // One turn: the transcript is read together with the pending preview (if any) for this
      // class and register date, so a follow-up revises it instead of starting from nothing.
      const result = await runTurn({
        transcript,
        workbook,
        date: attendanceDate,
        history: historyByName(recordDay(dayHistory, workbook, attendanceDate), workbook),
        staged,
        signal: opts.signal,
        confidence: opts.confidence ?? null,
        groqKey: effectiveGroqKey(settings),
        geminiKey: effectiveGeminiKey(settings),
        groqModel: settings.groqModel || DEFAULT_GROQ_MODEL,
        online,
        smsLang: settings.smsLang,
      });

      if (result.kind === 'noise') {
        if (!staged) setPipelineTrace(result.trace);
        setBanner({ tone: 'amber', title: 'Audio rejected by the noise gate', text: NOISE_MESSAGE });
        say(phrase('noisy', voiceLang.current));
        return;
      }
      if (result.kind === 'command') {
        if (result.command === 'confirm') confirmStaged();
        else if (result.command === 'undo') undoLast();
        else if (staged) discardStaged();
        else showToast('Nothing to cancel.', 'info');
        return;
      }
      if (result.kind === 'answer') {
        // Read-only: the pending preview and the workbook are left exactly as they are.
        setLastTrace(result.trace);
        setBanner({ tone: 'info', title: result.answer.title, text: `${result.answer.text} (Read from the attendance saved on this phone. Nothing was changed.)` });
        say(`${result.answer.title}. ${result.answer.status === 'recorded' && result.answer.absent.length > 0 ? result.answer.absent.join(', ') : ''}`);
        return;
      }
      if (result.kind === 'question') {
        setLastTrace(result.trace);
        setStaged(nextStaged(staged, result));
        setBanner({
          tone: 'amber',
          title: 'One question before I change anything',
          text: `${result.prompt}${result.options.length > 0 ? ` ${result.options.map((o, i) => `${i + 1}. ${o}`).join('  ')}` : ''}${result.staged ? ' Your preview is unchanged.' : ''}`,
        });
        say(result.prompt);
        return;
      }
      if (result.kind === 'kept') {
        setLastTrace(result.trace);
        setBanner({ tone: 'amber', title: result.title, text: result.message });
        say(result.title);
        return;
      }
      if (result.kind === 'empty') {
        if (!staged) setPipelineTrace(result.trace);
        setLastTrace(result.trace);
        // Say why the AI brain did not handle it: without it, only the built-in phrases are understood.
        const aiKey = effectiveGeminiKey(settings) || effectiveGroqKey(settings);
        const providerFailed = result.source === 'local' && !!result.notice && !!aiKey;
        const why =
          result.source !== 'local'
            ? `Understood by ${result.source === 'gemini' ? 'Gemini' : 'Groq'}, but it found no register change in that.`
            : result.notice
              ? aiKey
                ? `The AI brain was not used: ${result.notice}`
                : result.notice
              : aiKey
                ? 'The AI brain was not used.'
                : 'No AI key is set, so only simple commands work (attendance, MDM, marks, diary). Add a Gemini key for anything else.';
        setBanner({
          tone: result.source === 'local' && (result.notice || !aiKey) ? 'amber' : 'info',
          title: providerFailed ? 'The AI brain is unavailable right now' : 'Samajh nahi aaya - could not find an update in that',
          text: `${why}${staged ? ' Your preview is unchanged.' : ''} Try “Ravi Kumar absent, MDM 11” or “Maths marks: Sita 18”.`,
        });
        say(phrase('notUnderstood', voiceLang.current));
        return;
      }
      if (result.kind === 'uptodate') {
        setPipelineTrace(result.trace);
        setStaged(nextStaged(staged, result));
        setBanner({ tone: 'info', title: 'Already up to date', text: 'The sheet already matches what you said. Nothing to change.' });
        say(phrase('upToDate', voiceLang.current));
        return;
      }

      setPipelineTrace(result.trace);
      setLastTrace(result.trace);
      setStagedAt(result.at);
      setStaged(nextStaged(staged, result));
      // A fresh command must not carry another class's part of an older multi-class preview with it.
      if (result.mode === 'new') setExtraStages([]);
      const firstSheet = result.plan.mutations[0]?.sheet;
      if (firstSheet) setActiveTab(firstSheet);
      voiceLang.current = result.staged.intent.language;
      say(spokenPlan(result.plan, result.staged.intent.language));
    } finally {
      setBusy(false);
    }
  };

  /** Multi-grade: plans each class's part of the command against that class's own register. */
  const stageMultiClass = async (segments: { label: string; text: string }[], opts: RunOptions): Promise<void> => {
    const staged: { label: string; staged: StagedState; workbook: Workbook }[] = [];
    // A question about two classes ("6A aur 3B mein kal kaun absent tha?") is answered for each;
    // it used to be dropped (SF-41).
    const answers: QueryAnswer[] = [];
    for (const seg of segments) {
      const wb = seg.label === activeClassLabel ? workbook : loadClassForDay(seg.label, attendanceDate);
      if (!wb) continue;
      const result = await runPipeline({
        transcript: seg.text,
        workbook: wb,
        signal: opts.signal,
        confidence: opts.confidence ?? null,
        groqKey: effectiveGroqKey(settings),
        geminiKey: effectiveGeminiKey(settings),
        groqModel: settings.groqModel || DEFAULT_GROQ_MODEL,
        online,
      });
      if (result.kind === 'noise') {
        setBanner({ tone: 'amber', title: 'Audio rejected by the noise gate', text: NOISE_MESSAGE });
        say(phrase('noisy', voiceLang.current));
        return;
      }
      if (result.kind === 'query') {
        const history = historyByName(seg.label === activeClassLabel ? recordDay(dayHistory, workbook, attendanceDate) : loadAttendanceHistory(seg.label), wb);
        answers.push(answerRegisterQuery(result.query, history, seg.label, new Date()));
        continue;
      }
      if (result.kind !== 'staged') continue;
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
        text: `${answers.map((a) => (answers.length === 1 ? a.text : `${a.title}. ${a.text}`)).join(' ')} (Read from the attendance saved on this phone. Nothing was changed.)`,
      });
      say(answers.map((a) => `${a.title}. ${a.status === 'recorded' && a.absent.length > 0 ? a.absent.join(', ') : ''}`).join(' '));
      return;
    }
    if (staged.length === 0) {
      setBanner({ tone: 'info', title: 'Samajh nahi aaya - could not find an update in that', text: 'Try “6A mein Ravi absent, 3B mein Aarav absent”.' });
      say(phrase('notUnderstood', voiceLang.current));
      return;
    }
    const primary = staged.find((s) => s.label === activeClassLabel) ?? staged[0];
    if (primary.label !== activeClassLabel) switchClass(primary.label);
    const at = atDate(attendanceDate);
    setStagedAt(at);
    setStaged(primary.staged);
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
    say({ text: parts.map((p) => p.text).join(' '), lang, fallback: parts.map((p) => p.fallback).join(' ') });
  };

  /** Teacher decisions (name choice, auto-fix) for one of the multi-grade extra classes. */
  const applyExtraFix = useCallback((label: string, fix: PlanFix) => {
    setExtraStages((list) => list.map((e) => (e.label === label ? { ...e, staged: applyFix(e.staged, fix) } : e)));
  }, []);

  const applyPlanFix = useCallback((fix: PlanFix) => {
    setStaged((s) => (s ? applyFix(s, fix) : s));
  }, []);

  /**
   * Hands-free answer to the card's open question ("pehla wala", "Ravi Kumar", "skip").
   * Returns false when the text is not an answer, so the caller can treat it as a new command.
   */
  const answerByVoice = (text: string): boolean => {
    // The open class's own question is answered inside runTurn (same path as every other turn).
    // This only covers the other classes of a multi-class preview.
    if (!staged || !plan || plan.ambiguities.length > 0 || staged.question) return false;
    const extra = extraPlans.find((e) => e.plan.ambiguities.length > 0);
    const extraFix = extra ? resolveSpokenReply(text, extra.plan) : null;
    if (!extra || !extraFix) return false;
    applyExtraFix(extra.label, extraFix);
    return true;
  };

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
  const replaceWorkbook = useCallback((next: Workbook) => {
    setWorkbook(next);
    setUndoStack([]);
    setStaged(null);
    setExtraStages([]);
    setPipelineTrace([]);
    setBanner(null);
    setHighlight(null);
    setActiveTab(next.sheets[0]?.name ?? SMS_TAB);
  }, []);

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
    setSettings((s) => ({ ...DEFAULT_SETTINGS, groqKey: s.groqKey, groqModel: s.groqModel, muted: s.muted, micLang: s.micLang }));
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
  const switchClass = useCallback((label: string) => {
    const who = sessionRef.current;
    if (!who) return;
    if (who.role === 'teacher' && !who.classes.includes(label)) {
      showToast(`Class ${label} is not assigned to you.`, 'warn');
      return;
    }
    // Save current class before switching
    if (workbook.classLabel) saveClassWorkbook(workbook.classLabel, workbook);
    const today = toISODate(new Date());
    const wb = loadClassForDay(label, today);
    if (!wb) { showToast(`Could not load Class ${label}.`, 'warn'); return; }
    replaceWorkbook(wb);
    setAttendanceDate(today);
    setActiveClassLabel(label);
    saveActiveClassLabel(label);
    setDayHistory(loadAttendanceHistory(label));
    // The SMS queue and unsynced log are kept: queued messages still need sending and commits still need syncing.
    showToast(`Switched to Class ${label}.`, 'ok');
  }, [workbook, replaceWorkbook, showToast]);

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
    [dayHistory, showToast],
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
    (rowIndex: number, nextStatus: 'Present' | 'Absent') => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const now = toTimestamp(new Date());
      const att = inspectWorkbook(workbook).attendance;
      const statusCol = att?.cols.status;
      if (!att || !statusCol) return;
      const updatedCol = att.cols.updated;
      setWorkbook((wb) => ({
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
      }));
      flash([`${att.name}|${rowIndex}|${statusCol}`], 'commit');
      const row = workbook.sheets.find((x) => x.name === att.name)?.rows[rowIndex];
      const student = String(row?.[att.cols.name ?? 'Student_Name'] ?? '').trim();
      const before = String(row?.[statusCol] ?? '') || '(empty)';
      if (before !== nextStatus) {
        logEvent('attendance_tap', `${student || `Row ${rowIndex + 1}`} marked ${nextStatus} by tap`, {
          classLabel: workbook.classLabel,
          details: [{ text: `${student}: ${before} → ${nextStatus}`, student: student || undefined, attendance: true }],
        });
      }
    },
    [flash, workbook],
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
    (rowIndex: number, status: 'Present' | 'Absent') => {
      setAttDraft((d) => setDraftMark(workbook, draftInScope(d, workbook.classLabel, attendanceDate) ?? emptyDraft(workbook.classLabel, attendanceDate), rowIndex, status));
    },
    [workbook, attendanceDate],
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
    setUndoStack((st) => [...st, { ...result.undo, date: attendanceDate, smsIds: [], savedSeconds }].slice(-UNDO_LIMIT));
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
    toast,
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
    confirmStaged,
    discardStaged,
    undoLast,
    applyPlanFix,
    applyExtraFix,
    extraPlans,
    answerByVoice,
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
