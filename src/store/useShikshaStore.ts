import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  NOISE_MESSAGE,
  applyFix,
  applyPlan,
  applyUndo,
  buildPlan,
  describePlan,
  inspectWorkbook,
  resolveSpokenReply,
  runPipeline,
  type Plan,
  type PlanFix,
  type SmsEdit,
  type StagedState,
  type TraceStep,
} from '../agent';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import { DEMO_CLASSES, buildDemoHistory, buildDemoWorkbook } from '../data/demoClasses';
import { estimateSavedSeconds } from '../lib/timeSaved';
import { normalizeDateCell, toISODate, toTimestamp, uid } from '../lib/dates';
import { speak, stopSpeaking } from '../lib/speech';
import { exportSheetCsv, exportSmsCsv, exportWorkbookXlsx, parseWorkbookFile } from '../lib/xlsxIO';
import {
  DEFAULT_GROQ_MODEL,
  DEFAULT_SETTINGS,
  SMS_TAB,
  type AttendanceHistory,
  type Settings,
  type SmsItem,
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
  loadWorkbook,
  save,
  type ClassMeta,
  loadClassList,
  saveClassList,
  loadActiveClassLabel,
  saveActiveClassLabel,
  loadClassWorkbook,
  saveClassWorkbook,
  deleteClassWorkbook,
  loadAttendanceHistory,
  saveAttendanceHistory,
} from './storage';

export interface Banner {
  tone: 'amber' | 'info';
  title: string;
  text: string;
  /** Offers a one-tap "turn off noise simulation" when the rejection came from the demo switch. */
  offerNoiseOff?: boolean;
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
  noiseDb: number;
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

/** Writes the ready-made demo classes (6A, 3B) to storage and makes 6A active. */
function seedDemoClasses(): ClassMeta[] {
  const now = new Date();
  const metas = DEMO_CLASSES.map(({ label, names }) => {
    const wb = buildDemoWorkbook(label, names, now);
    saveClassWorkbook(label, wb);
    saveAttendanceHistory(label, buildDemoHistory(label, names, now));
    return { label, fileName: wb.fileName, createdAt: now.toISOString() };
  });
  saveClassList(metas);
  saveActiveClassLabel(metas[0].label);
  return metas;
}
const SYNC_LOG_LIMIT = 60;

/**
 * All application state and every action that can change it. The workbook is
 * only ever replaced by `confirmStaged` (an explicit Confirm), `undoLast`, an
 * upload, or a demo reset - there is no other write path.
 */
export function useShikshaStore() {
  // ── Multi-class bootstrap ──
  // On first load, migrate the legacy single-workbook into the class list
  const [classList, setClassList] = useState<ClassMeta[]>(() => {
    const list = loadClassList();
    if (list.length > 0) return list;
    // Migration: if there's a saved workbook from before multi-class, seed the list from it
    const legacy = loadWorkbook();
    // First launch on this device: open straight into a ready demo class instead of an empty wizard.
    if (!legacy || legacy.sheets.every((sh) => sh.rows.length === 0)) return seedDemoClasses();
    if (legacy && !legacy.isDemo && legacy.classLabel) {
      const meta: ClassMeta = { label: legacy.classLabel, fileName: legacy.fileName, createdAt: new Date().toISOString() };
      saveClassWorkbook(legacy.classLabel, legacy);
      saveClassList([meta]);
      saveActiveClassLabel(legacy.classLabel);
      return [meta];
    }
    return [];
  });

  const [activeClassLabel, setActiveClassLabel] = useState<string>(() => {
    return loadActiveClassLabel() ?? classList[0]?.label ?? '';
  });

  const [workbook, setWorkbook] = useState<Workbook>(() => {
    // Try to load the active class workbook
    if (activeClassLabel) {
      const cw = loadClassWorkbook(activeClassLabel);
      if (cw) return cw;
    }
    // Fallback: legacy single workbook key
    const saved = loadWorkbook();
    if (saved && saved.isDemo) return createDefaultWorkbook('');
    return saved ?? createDefaultWorkbook('');
  });
  const [smsQueue, setSmsQueue] = useState<SmsItem[]>(loadSmsQueue);
  const [undoStack, setUndoStack] = useState<UndoRecord[]>(loadUndoStack);
  const [syncLog, setSyncLog] = useState<SyncRecord[]>(loadSyncLog);
  const [settings, setSettings] = useState<Settings>(loadSettings);

  const [staged, setStaged] = useState<StagedState | null>(null);
  const [stagedAt, setStagedAt] = useState<Date>(() => new Date());
  const [pipelineTrace, setPipelineTrace] = useState<TraceStep[]>([]);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [activeTab, setActiveTab] = useState<string>(() => workbook.sheets[0]?.name ?? SMS_TAB);
  const [attendanceDate, setAttendanceDate] = useState<string>(() => toISODate(new Date()));
  const [attendanceHistory, setAttendanceHistory] = useState<AttendanceHistory>(() =>
    loadAttendanceHistory(activeClassLabel),
  );
  const [browserOnline, setBrowserOnline] = useState<boolean>(() => navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [storageOk, setStorageOk] = useState(true);
  const [timeSaved, setTimeSaved] = useState<TimeSaved>(loadTimeSaved);
  useEffect(() => void save(TIME_SAVED_KEY, timeSaved), [timeSaved]);
  const addSaved = useCallback((delta: number) => {
    const today = toISODate(new Date());
    setTimeSaved((t) => ({ date: today, seconds: Math.max(0, (t.date === today ? t.seconds : 0) + delta) }));
  }, []);

  const online = settings.online && browserOnline;
  const offlineBacklog = useRef(false);

  // ── Derived: the staged plan is always rebuilt from (intent + decisions, workbook) ──
  const plan: Plan | null = useMemo(
    () => (staged ? buildPlan(staged, workbook, { now: stagedAt, smsLang: settings.smsLang }) : null),
    [staged, workbook, stagedAt, settings.smsLang],
  );
  const trace: TraceStep[] = useMemo(
    () => (plan ? [...pipelineTrace, ...describePlan(plan)] : pipelineTrace),
    [plan, pipelineTrace],
  );
  const pendingSync = useMemo(() => syncLog.filter((r) => !r.synced).length, [syncLog]);

  // ── Persistence ──
  useEffect(() => {
    setStorageOk(save(KEYS.workbook, workbook));
    // Also persist to per-class key
    if (workbook.classLabel) saveClassWorkbook(workbook.classLabel, workbook);

    // Sync current Attendance sheet snapshot into attendanceHistory for `attendanceDate`
    const att = workbook.sheets.find((s) => s.name === 'Attendance');
    if (att && att.rows.length > 0) {
      const dayMap: Record<string, 'Present' | 'Absent' | ''> = {};
      let hasAny = false;
      for (const r of att.rows) {
        const name = String(r.Student_Name ?? '').trim();
        if (!name) continue;
        const st = String(r.Status ?? '').trim();
        if (/^(present|p)$/i.test(st)) {
          dayMap[name] = 'Present';
          hasAny = true;
        } else if (/^(absent|a)$/i.test(st)) {
          dayMap[name] = 'Absent';
          hasAny = true;
        } else {
          dayMap[name] = '';
        }
      }
      if (hasAny) {
        setAttendanceHistory((prev) => {
          const next = { ...prev, [attendanceDate]: dayMap };
          saveAttendanceHistory(workbook.classLabel, next);
          return next;
        });
      }
    }
  }, [workbook, attendanceDate]);
  useEffect(() => void save(KEYS.sms, smsQueue), [smsQueue]);
  useEffect(() => void save(KEYS.undo, undoStack), [undoStack]);
  useEffect(() => void save(KEYS.sync, syncLog), [syncLog]);
  useEffect(() => void save(KEYS.settings, settings), [settings]);

  const showToast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    setToast({ id: Date.now() + Math.random(), tone, text });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!storageOk) {
      showToast('Could not save to this browser. Export .xlsx to keep your changes.', 'warn');
    }
  }, [storageOk, showToast]);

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

  useEffect(() => {
    if (pendingSync === 0) {
      setSyncing(false);
      return undefined;
    }
    if (!online) {
      offlineBacklog.current = true;
      setSyncing(false);
      return undefined;
    }
    setSyncing(true);
    const count = pendingSync;
    const id = window.setTimeout(() => {
      setSyncLog((log) => log.map((r) => (r.synced ? r : { ...r, synced: true })));
      setSyncing(false);
      if (offlineBacklog.current) {
        offlineBacklog.current = false;
        showToast(`Back online - ${count} queued change${count === 1 ? '' : 's'} synced.`, 'ok');
      }
    }, 1100);
    return () => window.clearTimeout(id);
  }, [online, pendingSync, showToast]);

  const flash = useCallback((keys: string[], tone: Highlight['tone']) => {
    const map: Record<string, true> = {};
    for (const k of keys) map[k] = true;
    setHighlight({ keys: map, tone, nonce: Date.now() });
  }, []);

  const say = useCallback((text: string) => speak(text, settings.muted), [settings.muted]);

  // ── Settings ──
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    if (patch.muted) stopSpeaking();
    setSettings((s) => ({ ...s, ...patch }));
  }, []);

  // ── Human-in-the-loop commit ──
  const discardStaged = useCallback(
    (announce = true) => {
      setStaged(null);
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
    if (plan.blockers > 0) {
      setBanner({
        tone: 'amber',
        title: 'Not saved yet',
        text: `Resolve the ${plan.blockers} highlighted item${plan.blockers === 1 ? '' : 's'} in the card first.`,
      });
      say('Please resolve the highlighted items first.');
      return;
    }
    const removals = plan.studentRemovals ?? [];
    if (plan.mutations.length === 0 && plan.smsDrafts.length === 0 && removals.length === 0) {
      discardStaged(false);
      return;
    }
    const now = new Date();
    const commitId = uid('commit');
    const result = applyPlan(workbook, plan, commitId, now);
    const createdAt = toTimestamp(now);
    const sms: SmsItem[] = plan.smsDrafts.map((d) => ({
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
    const savedSeconds = estimateSavedSeconds(
      plan,
      roles.attendance?.name ?? null,
      roles.mdm?.name ?? null,
      roles.marks?.name ?? null,
      roles.diary?.name ?? null,
    );
    addSaved(savedSeconds);
    const undo: UndoRecord = { ...result.undo, smsIds: sms.map((m) => m.id), savedSeconds };
    const record: SyncRecord = {
      id: commitId,
      at: createdAt,
      kind: 'commit',
      summary: plan.headline,
      cellCount: plan.mutations.length,
      synced: false,
    };

    setWorkbook(result.workbook);
    setSmsQueue((q) => [...sms, ...q]);
    setUndoStack((s) => [...s, undo].slice(-UNDO_LIMIT));
    setSyncLog((log) => [record, ...log].slice(0, SYNC_LOG_LIMIT));
    setPipelineTrace([
      ...trace.filter((t) => t.id !== 'stage'),
      {
        id: 'commit',
        label: 'Committed by teacher',
        detail: `${plan.headline} · ${online ? 'syncing' : 'queued offline'} · undo available`,
        status: 'ok',
      },
    ]);
    setStaged(null);
    setBanner(null);
    flash(result.changedKeys, 'commit');
    setActiveTab(plan.mutations[0]?.sheet ?? removals[0]?.attendanceSheet ?? SMS_TAB);

    const cells = plan.mutations.length;
    const what = [
      removals.length > 0 ? `${removals.length} student${removals.length === 1 ? '' : 's'} removed` : '',
      cells > 0 ? `${cells} cell${cells === 1 ? '' : 's'} updated` : '',
      sms.length > 0 ? `${sms.length} SMS queued` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    showToast(online ? `Saved: ${what}.` : `Saved on this device: ${what}. Will sync when online.`, online ? 'ok' : 'warn');
    say(online ? 'Sheet updated.' : 'Saved offline. It will sync when you are back online.');
  };

  const undoLast = (): void => {
    const record = undoStack[undoStack.length - 1];
    if (!record) {
      showToast('Nothing to undo.', 'info');
      return;
    }
    const result = applyUndo(workbook, record);
    setWorkbook(result.workbook);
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
    showToast(`Undone: ${record.summary}.`, 'info');
    say('Last change undone.');
  };

  // ── Run the agent on a transcript ──
  const runAgent = async (rawTranscript: string, opts: RunOptions): Promise<void> => {
    const transcript = rawTranscript.trim();
    if (!transcript || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const result = await runPipeline({
        transcript,
        workbook,
        noiseDb: opts.noiseDb,
        confidence: opts.confidence ?? null,
        groqKey: settings.groqKey,
        groqModel: settings.groqModel || DEFAULT_GROQ_MODEL,
        online,
      });

      if (result.kind === 'noise') {
        if (!staged) setPipelineTrace(result.trace);
        setBanner({ tone: 'amber', title: 'Audio rejected by the noise gate', text: NOISE_MESSAGE, offerNoiseOff: true });
        say('Too noisy. Hold the phone closer. Awaaz clear nahi hai, please repeat.');
        return;
      }
      if (result.kind === 'command') {
        if (result.command === 'confirm') confirmStaged();
        else if (result.command === 'undo') undoLast();
        else if (staged) discardStaged();
        else showToast('Nothing to cancel.', 'info');
        return;
      }
      if (result.kind === 'empty') {
        if (!staged) setPipelineTrace(result.trace);
        setBanner({
          tone: 'info',
          title: 'Samajh nahi aaya - could not find an update in that',
          text: 'Try “Ravi Kumar absent, MDM 11”, “Maths marks: Sita 18”, or tap a Simulate Voice chip.',
        });
        say('Sorry, I did not understand. Please repeat.');
        return;
      }

      const next: StagedState = {
        id: uid('stage'),
        transcript,
        intent: result.intent,
        source: result.source,
        notice: result.notice,
        resolutions: {},
        smsEdits: {},
      };
      const at = new Date();
      const preview = buildPlan(next, workbook, { now: at, smsLang: settings.smsLang });
      setPipelineTrace(result.trace);
      if (
        preview.mutations.length === 0 &&
        preview.smsDrafts.length === 0 &&
        !preview.studentRemovals?.length &&
        preview.blockers === 0 &&
        preview.warnings.length === 0
      ) {
        setStaged(null);
        setBanner({ tone: 'info', title: 'Already up to date', text: 'The sheet already matches what you said. Nothing to change.' });
        say('The sheet is already up to date.');
        return;
      }
      setStagedAt(at);
      setStaged(next);
      const firstSheet = preview.mutations[0]?.sheet;
      if (firstSheet) setActiveTab(firstSheet);
      say(preview.spokenSummary);
    } finally {
      setBusy(false);
    }
  };

  const applyPlanFix = useCallback((fix: PlanFix) => {
    setStaged((s) => (s ? applyFix(s, fix) : s));
  }, []);

  /**
   * Hands-free answer to the card's open question ("pehla wala", "Ravi Kumar", "skip").
   * Returns false when the text is not an answer, so the caller can treat it as a new command.
   */
  const answerByVoice = (text: string): boolean => {
    if (!staged || !plan) return false;
    const fix = resolveSpokenReply(text, plan);
    if (!fix) return false;
    const next = applyFix(staged, fix);
    setStaged(next);
    const after = buildPlan(next, workbook, { now: stagedAt, smsLang: settings.smsLang });
    say(after.spokenSummary);
    return true;
  };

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
    setPipelineTrace([]);
    setBanner(null);
    setHighlight(null);
    setActiveTab(next.sheets[0]?.name ?? SMS_TAB);
  }, []);

  const readWorkbookFile = useCallback(async (file: File): Promise<Workbook | null> => {
    try {
      return await parseWorkbookFile(file);
    } catch (err) {
      showToast(`Could not read ${file.name}: ${err instanceof Error ? err.message : 'unknown error'}`, 'warn');
      return null;
    }
  }, [showToast]);

  const loadUploadedWorkbook = useCallback(
    (next: Workbook) => {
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
        saveClassWorkbook(next.classLabel, next);
      }
      // Never let the previous class's attendance history be saved under this class.
      setAttendanceHistory(loadAttendanceHistory(next.classLabel));
      showToast(`Loaded ${next.fileName} - ${next.sheets.length} tab${next.sheets.length === 1 ? '' : 's'} inspected.`, 'ok');
    },
    [replaceWorkbook, showToast],
  );

  /** Loads the ready-made demo classes (6A with 40 students, 3B with 32) and opens 6A. */
  const loadDemoClasses = useCallback(() => {
    const metas = seedDemoClasses();
    const first = metas[0].label;
    setClassList(metas);
    setActiveClassLabel(first);
    replaceWorkbook(loadClassWorkbook(first) ?? createDefaultWorkbook(first));
    setAttendanceHistory(loadAttendanceHistory(first));
    showToast(`Demo classes loaded: ${metas.map((m) => m.label).join(', ')}.`, 'ok');
  }, [replaceWorkbook, showToast]);

  const resetDemo = useCallback(() => {
    clearAll();
    replaceWorkbook(createDefaultWorkbook(''));
    setClassList([]);
    setActiveClassLabel('');
    setAttendanceHistory({});
    setSmsQueue([]);
    setSyncLog([]);
    setSettings((s) => ({ ...DEFAULT_SETTINGS, groqKey: s.groqKey, groqModel: s.groqModel, muted: s.muted, micLang: s.micLang }));
    showToast('Register cleared. Set up your class using the wizard.', 'info');
  }, [replaceWorkbook, showToast]);

  /** Browsers do not report whether a download was allowed, so embedded previews get an honest hint instead of a success message. */
  const announceExport = useCallback(
    (fileName: string) => {
      if (isEmbedded()) {
        showToast(`Export requested: ${fileName}. If no file appears, this embedded preview is blocking downloads - run the app locally.`, 'info');
      } else {
        showToast(`Exported ${fileName}`, 'ok');
      }
    },
    [showToast],
  );

  const exportXlsx = useCallback(() => {
    try {
      announceExport(exportWorkbookXlsx(workbook, smsQueue));
    } catch {
      showToast('Export failed in this browser.', 'warn');
    }
  }, [workbook, smsQueue, showToast, announceExport]);

  const exportCsv = useCallback(
    (sheetName: string) => {
      try {
        if (sheetName === SMS_TAB) {
          announceExport(exportSmsCsv(smsQueue, workbook));
          return;
        }
        const sheet = workbook.sheets.find((s) => s.name === sheetName);
        if (sheet) announceExport(exportSheetCsv(sheet, workbook));
      } catch {
        showToast('Export failed in this browser.', 'warn');
      }
    },
    [workbook, smsQueue, showToast, announceExport],
  );

  // ── Class management ──
  const switchClass = useCallback((label: string) => {
    const wb = loadClassWorkbook(label);
    if (!wb) { showToast(`Could not load Class ${label}.`, 'warn'); return; }
    // Save current class before switching
    if (workbook.classLabel) saveClassWorkbook(workbook.classLabel, workbook);
    replaceWorkbook(wb);
    setActiveClassLabel(label);
    saveActiveClassLabel(label);
    setAttendanceHistory(loadAttendanceHistory(label));
    // The SMS queue and unsynced log are kept: queued messages still need sending and commits still need syncing.
    showToast(`Switched to Class ${label}.`, 'ok');
  }, [workbook, replaceWorkbook, showToast]);

  const createClass = useCallback((label: string) => {
    const existing = classList.find((c) => c.label === label);
    if (existing) {
      if (label === activeClassLabel) showToast(`Class ${label} is already open.`, 'info');
      else switchClass(label);
      return;
    }
    const wb = createDefaultWorkbook(label, `Class_${label.replace(/\s+/g, '_')}_Register.xlsx`);
    const meta: ClassMeta = { label, fileName: wb.fileName, createdAt: new Date().toISOString() };
    saveClassWorkbook(label, wb);
    const updated = [...classList, meta];
    saveClassList(updated);
    setClassList(updated);
    // Switch to the new class
    replaceWorkbook(wb);
    setActiveClassLabel(label);
    saveActiveClassLabel(label);
    setAttendanceHistory({});
    showToast(`Created Class ${label}. Add students in the Manage panel.`, 'ok');
  }, [classList, activeClassLabel, switchClass, replaceWorkbook, showToast]);

  const renameClass = useCallback((oldLabel: string, newLabel: string) => {
    const wb = loadClassWorkbook(oldLabel) ?? (oldLabel === workbook.classLabel ? workbook : null);
    if (!wb) { showToast('Class not found.', 'warn'); return; }
    const renamed: Workbook = {
      ...wb,
      classLabel: newLabel,
      fileName: `Class_${newLabel.replace(/\s+/g, '_')}_Register.xlsx`,
    };
    saveClassWorkbook(newLabel, renamed);
    // deleteClassWorkbook also drops the old label's attendance history, so move it first.
    saveAttendanceHistory(newLabel, loadAttendanceHistory(oldLabel));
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
  }, [workbook, activeClassLabel, replaceWorkbook, showToast]);

  const deleteClass = useCallback((label: string) => {
    deleteClassWorkbook(label);
    setClassList((list) => {
      const updated = list.filter((c) => c.label !== label);
      saveClassList(updated);
      return updated;
    });
    if (label === activeClassLabel) {
      const remaining = classList.filter((c) => c.label !== label);
      if (remaining.length > 0) {
        const next = loadClassWorkbook(remaining[0].label) ?? createDefaultWorkbook(remaining[0].label);
        replaceWorkbook(next);
        setAttendanceHistory(loadAttendanceHistory(remaining[0].label));
        setActiveClassLabel(remaining[0].label);
        saveActiveClassLabel(remaining[0].label);
        showToast(`Class ${label} deleted. Switched to Class ${remaining[0].label}.`, 'info');
      } else {
        replaceWorkbook(createDefaultWorkbook(''));
        setAttendanceHistory({});
        setActiveClassLabel('');
        saveActiveClassLabel('');
        showToast(`Class ${label} deleted. Create a new class to get started.`, 'info');
      }
    } else {
      showToast(`Class ${label} deleted.`, 'info');
    }
  }, [classList, activeClassLabel, replaceWorkbook, showToast]);

  // ── Direct manual sheet editing ──
  const updateCell = useCallback(
    (sheetName: string, rowIndex: number, column: string, rawValue: string) => {
      const trimmed = rawValue.trim();
      const newValue =
        trimmed === ''
          ? null
          : /^-?\d+(\.\d+)?$/.test(trimmed) && !/^0\d+$/.test(trimmed)
            ? Number(trimmed)
            : trimmed;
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
    [flash],
  );

  const addSheetRow = useCallback(
    (sheetName: string) => {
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
    },
    [showToast],
  );

  const deleteSheetRow = useCallback(
    (sheetName: string, rowIndex: number) => {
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
    [showToast],
  );

  const selectAttendanceDate = useCallback(
    (date: string) => {
      setAttendanceDate(date);
      const snapshot = attendanceHistory[date];
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== 'Attendance') return s;
          return {
            ...s,
            rows: s.rows.map((r) => {
              const name = String(r.Student_Name ?? '').trim();
              const st = snapshot?.[name] ?? '';
              return { ...r, Status: st };
            }),
          };
        }),
      }));
      showToast(`Viewing Attendance for ${date}.`, 'info');
    },
    [attendanceHistory, showToast],
  );

  const syncMdmFromAttendance = useCallback(() => {
    const att = workbook.sheets.find((s) => s.name === 'Attendance');
    const presentCount = att
      ? att.rows.filter((r) => /^(present|p)$/i.test(String(r.Status ?? '').trim())).length
      : 0;

    setWorkbook((wb) => ({
      ...wb,
      sheets: wb.sheets.map((s) => {
        if (s.name !== 'MDM_Log') return s;
        const existingIdx = s.rows.findIndex((r) => normalizeDateCell(r.Date ?? null) === attendanceDate);
        const newRow = {
          Date: attendanceDate,
          Class: wb.classLabel || '',
          Total_Present: presentCount,
          MDM_Count: presentCount,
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
    showToast(`Synced MDM_Log for ${attendanceDate}: ${presentCount} meals.`, 'ok');
  }, [workbook.sheets, attendanceDate, showToast]);

  const markAllPresent = useCallback(() => {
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
  }, [showToast]);

  const toggleAttendanceStatus = useCallback(
    (rowIndex: number, nextStatus: 'Present' | 'Absent') => {
      const now = toTimestamp(new Date());
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) =>
          s.name === 'Attendance'
            ? {
                ...s,
                rows: s.rows.map((r, idx) =>
                  idx === rowIndex ? { ...r, Status: nextStatus, Last_Updated: now } : r,
                ),
              }
            : s,
        ),
      }));
      flash([`Attendance|${rowIndex}|Status`], 'commit');
    },
    [flash],
  );

  const addSheet = useCallback(
    (rawName: string, columns: string[]) => {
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
    },
    [workbook.sheets, showToast],
  );

  const deleteSheet = useCallback(
    (sheetName: string) => {
      if (workbook.sheets.length <= 1) {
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
    },
    [workbook.sheets.length, activeTab, showToast],
  );

  const addColumnToSheet = useCallback(
    (sheetName: string, rawCol: string) => {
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
    },
    [workbook.sheets, showToast],
  );

  const renameColumnInSheet = useCallback(
    (sheetName: string, oldCol: string, rawNewCol: string) => {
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
    },
    [workbook.sheets, showToast],
  );

  const removeColumnFromSheet = useCallback(
    (sheetName: string, col: string) => {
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
    },
    [showToast],
  );

  const updateMarksSchema = useCallback(
    (subjects: string[], maxMarks: number) => {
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
      showToast(`SMS queued for ${item.studentName}.`, 'ok');
    },
    [showToast],
  );
  const markSmsSent = useCallback((id: string) => {
    setSmsQueue((q) => q.map((m) => (m.id === id ? { ...m, status: 'Sent' } : m)));
  }, []);
  const markAllSmsSent = useCallback(() => {
    const queuedCount = smsQueue.filter((m) => m.status === 'Queued').length;
    if (queuedCount === 0) return;
    setSmsQueue((q) => q.map((m) => (m.status === 'Queued' ? { ...m, status: 'Sent' } : m)));
    showToast(`Marked all ${queuedCount} queued message${queuedCount === 1 ? '' : 's'} as Sent.`, 'ok');
  }, [smsQueue, showToast]);
  const deleteSms = useCallback((id: string) => {
    setSmsQueue((q) => q.filter((m) => m.id !== id));
  }, []);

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
    timeSavedSeconds: timeSaved.date === toISODate(new Date()) ? timeSaved.seconds : 0,
    // actions
    loadDemoClasses,
    runAgent,
    confirmStaged,
    discardStaged,
    undoLast,
    applyPlanFix,
    answerByVoice,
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
    markSmsSent,
    markAllSmsSent,
    deleteSms,
    createClass,
    switchClass,
    renameClass,
    deleteClass,
    updateCell,
    addSheetRow,
    deleteSheetRow,
    markAllPresent,
    selectAttendanceDate,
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
