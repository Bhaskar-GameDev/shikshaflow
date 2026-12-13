import type { SignalLevel } from '../voice/signal';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BarChart3, BookOpen, CalendarDays, Check, ChevronRight, ClipboardList, Cloud, Info, Keyboard, LoaderCircle, MessageSquareText, Mic, NotebookPen, Pencil, Play, Smartphone, Square, Table2, TriangleAlert, Undo2, UserCheck, UsersRound, Utensils, Volume2, VolumeX, Wifi, WifiOff, X, Zap } from 'lucide-react';
import { assessSignal, detectCommand, matchName, rosterKey } from '../agent';
import { rosterOf } from '../lib/studentHistory';
import { canSpeak } from '../lib/speech';
import { DEMO_NOISY_SIGNAL, DEMO_SCENARIOS, type DemoScenario } from '../data/demoScenarios';
import { attendanceState, hasMealsTab, mealsRecorded } from '../lib/attendanceDraft';
import { shortTime, toISODate } from '../lib/dates';
import { smsWaiting } from '../lib/smsQueue';
import type { ShikshaStore } from '../store/useShikshaStore';
import { useVoice, type HeardMeta } from '../voice/useVoice';
import { effectiveGeminiKey, effectiveGroqKey, effectiveSarvamKey } from '../types';
import { AttendanceScreen } from './AttendanceScreen';
import { ClassPlanCard } from './ClassPlanCard';
import { DiffCard, TraceList } from './DiffCard';
import { ReadingCheck, type ReadingPreset } from './ReadingCheck';
import { RiskCard } from './RiskCard';
import { NoiseMeter } from './NoiseMeter';
import { SetupWizard } from './SetupWizard';

/** Register words Sarvam should also listen for, after the student names. */
const KEYTERMS = ['MDM', 'mid-day meal', 'absent', 'present', 'UT1', 'UT2'];

// Built once, and the answers kept: this is asked for on every re-render, toasts and sync ticks
// included, and building a date formatter is the expensive part of it.
const LONG_DATE = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const longDates = new Map<string, string>();

/** "Mon 30 Nov 2026" */
function longDate(iso: string): string {
  const known = longDates.get(iso);
  if (known !== undefined) return known;
  const [y, m, d] = iso.split('-').map(Number);
  const text = LONG_DATE.format(new Date(y, m - 1, d));
  longDates.set(iso, text);
  return text;
}
/** One input event that adds this many characters is a dictation app (Wispr Flow desktop) or a paste, not typing. */
const DICTATION_BURST_CHARS = 8;
/**
 * Short dictated replies ("confirm", "undo", "haan") are under that length and never ran by
 * themselves (SF-32). A whole reply word landing in one input event is dictation too; a typed one
 * arrives a letter at a time and still waits for Enter.
 */
function isDictatedReply(text: string, added: number): boolean {
  return added >= 2 && added >= text.trim().length && detectCommand(text) !== null;
}
/** Quiet time after a burst before the agent runs, so a multi-part dictation can finish landing. */
const AUTO_RUN_DELAY_MS = 1200;

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

const READING_RE = /\b(?:reading|padhai|padhna|chaduvu|chadavadam)\b.*\b(?:check|test|start|shuru|karo|cheyyi)\b|\b(?:start|shuru)\b.*\breading\b/i;
const READING_FILLER = /\b(?:start|shuru|reading|padhai|padhna|chaduvu|chadavadam|check|test|for|of|level|ka|ki|ke|ko|karo|kijiye|cheyyi|please|student|the|a)\b|\d/gi;

/** "Start reading check for Arjun, level 2" -> { student: 'Arjun Reddy', level: 2 }, or null. */
function parseReadingCommand(text: string, names: string[]): ReadingPreset | null {
  if (!READING_RE.test(text)) return null;
  const level = Number(/\blevel\s*(\d)/i.exec(text)?.[1] ?? 2);
  const spoken = text.replace(READING_FILLER, ' ').replace(/[^a-z\s]/gi, ' ').trim();
  const roster = names.map((name, rowIndex) => ({ rowIndex, name, roll: '', key: rosterKey(name, '') }));
  const m = spoken ? matchName(spoken, roster) : null;
  return {
    student: m?.kind === 'resolved' ? m.entry.name : '',
    level: level === 1 || level === 3 ? level : 2,
  };
}

/**
 * The teacher's daily home: which class and day, one way to speak or type an update, and the
 * state of today's attendance and meals. Attendance and the reading check open from here.
 */
export function VoiceHub({
  store,
  onOpenManage,
  onOpenProfile,
  onOpenPanel,
  onOpenStudents,
  onBackToOverview,
  readingRequest,
  covered,
}: {
  store: ShikshaStore;
  covered: boolean;
  onOpenManage: () => void;
  onOpenProfile: (name: string) => void;
  /** Opens the register, parent messages or reports; `tab` picks the marks or diary sheet. */
  onOpenPanel: (panel: 'sheet' | 'sms' | 'reports', tab?: 'marks' | 'diary') => void;
  onOpenStudents: () => void;
  /** Headteacher only: back to the school overview. */
  onBackToOverview?: (() => void) | null;
  /** Set by "New reading check" in a profile; the nonce re-triggers for the same student. */
  readingRequest: (ReadingPreset & { nonce: number }) | null;
}) {
  const { settings, staged, plan, banner, busy, undoStack, workbook } = store;
  type Mode = 'home' | 'attendance' | 'reading';
  const [mode, setMode] = useState<Mode>('home');
  /** The typing box: open by default with a keyboard (desktop dictation types into it), behind "Type instead" on phones. */
  const [typing, setTyping] = useState<boolean>(() => !(typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches));
  const [listenForReply, setListenForReply] = useState(false);
  const resumeMic = useRef<(() => void) | null>(null);
  const interaction = useRef(0);
  const [mealsOpen, setMealsOpen] = useState(false);
  const [mealsText, setMealsText] = useState('');
  const [readingPreset, setReadingPreset] = useState<ReadingPreset | null>(null);
  useEffect(() => {
    if (readingRequest) {
      setMode('reading');
      setReadingPreset({ student: readingRequest.student, level: readingRequest.level });
    }
  }, [readingRequest]);
  const [transcript, setTranscript] = useState('');
  const confidence = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const autoTimer = useRef<number | null>(null);
  /** What the agent last heard (mic, demo or dictation), shown in the speech bubble. */
  const [heard, setHeard] = useState<{ text: string; meta: HeardMeta | 'demo' | 'typed' } | null>(null);
  const [demo, setDemo] = useState<{ id: string; phase: 'listening' | 'speaking'; shown: string } | null>(null);
  /** Simulated level for the "Noisy class" demo button only. */
  const demoSignal = useRef<SignalLevel | null>(null);

  const rosterNames = useMemo(() => rosterOf(workbook).map((s) => s.name), [workbook]);
  const hasStudents = rosterNames.length > 0;
  const example = hasStudents ? `${rosterNames[0]} absent, MDM ${rosterNames.length - 1}` : 'How many meals today?';

  const cancelAutoRun = (): void => {
    if (autoTimer.current !== null) window.clearTimeout(autoTimer.current);
    autoTimer.current = null;
  };

  /** An answer to the card's open question, a control word, or a new command. */
  const submit = (text: string, conf: number | null, meta: HeardMeta | 'demo' | 'typed'): void => {
    cancelAutoRun();
    const said = text.trim();
    if (!said || store.busy || covered || mode !== 'home') return;
    const turn = ++interaction.current;
    confidence.current = null;
    setDemo(null);
    setTranscript('');
    setHeard({ text: said, meta });
    const signal = meta === 'typed' ? null : meta === 'demo' ? demoSignal.current : meta.signal ?? null;
    demoSignal.current = null;
    const reading = assessSignal(said, signal, conf).ok && parseReadingCommand(said, rosterNames);
    if (reading) {
      setReadingPreset(reading);
      setMode('reading');
      return;
    }
    void store.runAgent(said, {
      signal, confidence: conf,
      onPromptEnd: typeof meta === 'object' && listenForReply ? () => {
        if (turn === interaction.current && !document.hidden) resumeMic.current?.();
      } : undefined,
    });
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  // Sarvam listens for this class's student names first, then a few register words.
  const keyterms = useMemo(() => [...rosterNames, ...KEYTERMS], [rosterNames]);
  const voice = useVoice({
    sarvamKey: effectiveSarvamKey(),
    online: store.online,
    micLang: settings.micLang,
    keyterms,
    onText: (text, meta) => submitRef.current(text, meta.confidence, meta),
  });
  resumeMic.current = listenForReply && !settings.muted && !covered && mode === 'home' && staged && !busy && voice.phase === 'idle' && voice.engine !== 'none' ? voice.toggle : null;

  useEffect(() => {
    const interrupt = (): void => {
      ++interaction.current;
      voice.cancel();
      cancelAutoRun();
      setDemo(null);
    };
    if (covered || mode !== 'home') interrupt();
    const onVisibility = (): void => { if (document.hidden) interrupt(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      ++interaction.current;
      resumeMic.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [voice.cancel, covered, mode]);

  // Keep the command box focused so the Wispr Flow desktop hotkey types into it - never stealing
  // focus from another field, and never popping the keyboard on touch screens.
  useEffect(() => {
    if (busy || voice.phase !== 'idle') return;
    const active = document.activeElement;
    const typingElsewhere =
      active instanceof HTMLElement &&
      active !== boxRef.current &&
      (active.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (!typingElsewhere && !touch) boxRef.current?.focus({ preventScroll: true });
  }, [busy, voice.phase, staged?.id]);

  useEffect(() => cancelAutoRun, []);
  useEffect(() => {
    if (staged) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [staged?.id]);

  /** Plays a scenario as if spoken: listening, words appearing, then the agent runs. */
  const playDemo = async (s: DemoScenario): Promise<void> => {
    if (demo || busy || voice.phase !== 'idle') return;
    const turn = ++interaction.current;
    demoSignal.current = s.noisy ? DEMO_NOISY_SIGNAL : null;
    setHeard(null);
    setDemo({ id: s.id, phase: 'listening', shown: '' });
    await wait(900);
    const words = s.transcript.split(' ');
    for (let i = 1; i <= words.length; i++) {
      if (turn !== interaction.current) return;
      setDemo({ id: s.id, phase: 'speaking', shown: words.slice(0, i).join(' ') });
      await wait(Math.max(45, 1400 / words.length));
    }
    await wait(350);
    if (turn !== interaction.current) return;
    setDemo(null);
    submitRef.current(s.transcript, null, 'demo');
  };

  const run = (): void => submit(transcript, confidence.current, 'typed');
  const lastCommit = [...undoStack].reverse().find((entry) => !entry.classLabel || entry.classLabel === workbook.classLabel);
  const heardBadge = (() => {
    if (!heard) return null;
    const m = heard.meta;
    if (m === 'demo') return 'Demo script';
    if (m === 'typed') return 'Typed / dictated';
    if (m.engine === 'sarvam') {
      const secs = m.latencyMs !== null ? ` · ${(m.latencyMs / 1000).toFixed(2)}s` : '';
      return `Transcribed by Sarvam AI${secs}`;
    }
    return "Heard by this phone's speech";
  })();

  const extraBlockers = store.extraPlans.reduce((n, e) => n + e.plan.blockers, 0);
  const extraChanges = store.extraPlans.some(({ plan }) =>
    plan.mutations.length || plan.smsDrafts.length || plan.structural?.length || plan.studentRemovals?.length,
  );

  const todayIso = toISODate(new Date());
  const viewingPast = store.attendanceDate !== todayIso;
  const dateWords = longDate(store.attendanceDate);
  const dateLabel = viewingPast ? dateWords : `Today, ${dateWords}`;
  const cls = workbook.classLabel ? `Class ${workbook.classLabel}` : 'No class yet';

  if (mode === 'reading') {
    return (
      <div className="mx-auto w-full max-w-[480px] space-y-3 p-3 sm:p-4">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setMode('home')} className="btn-ghost min-h-11 shrink-0 px-3">
            <ArrowLeft size={18} aria-hidden />
            Home
          </button>
          <div className="min-w-0">
            <h2 className="text-lg font-bold leading-tight text-slate-900">Reading check</h2>
            <p className="truncate text-sm text-slate-600">{cls}</p>
          </div>
        </div>
        <ReadingCheck store={store} preset={readingPreset} onOpenProfile={onOpenProfile} />
      </div>
    );
  }

  if (mode === 'attendance') {
    return (
      <div className="mx-auto w-full max-w-[480px] p-3 sm:p-4">
        <AttendanceScreen store={store} dateLabel={dateLabel} onBack={() => setMode('home')} onOpenManage={onOpenManage} />
      </div>
    );
  }

  // ── Today's two daily jobs, from the register itself ──
  const att = attendanceState(workbook);
  const meals = mealsRecorded(workbook, store.attendanceDate);
  const mealsTab = hasMealsTab(workbook);
  const attDone = att.state === 'done' && store.draftChanges === 0;
  const attStatus =
    store.draftChanges > 0
      ? `${store.draftChanges} change${store.draftChanges === 1 ? '' : 's'} not saved yet`
      : att.state === 'no-students'
        ? 'No students in this class yet'
        : att.state === 'not-started'
          ? 'Attendance not started'
          : att.state === 'partial'
            ? `${att.unmarked} student${att.unmarked === 1 ? '' : 's'} unmarked · ${att.present} present, ${att.absent} absent`
            : `Done · ${att.present} present, ${att.absent} absent`;
  const attAction =
    store.draftChanges > 0 ? 'Continue' : att.state === 'no-students' ? 'Add students' : att.state === 'not-started' ? 'Take attendance' : att.state === 'partial' ? 'Finish' : 'View or change';
  const mealsNum = mealsText.trim() === '' ? null : Number(mealsText);
  const mealsBad = mealsNum === null || !Number.isInteger(mealsNum) || mealsNum < 0 || (att.roster > 0 && mealsNum > att.roster);
  // Drafts and messages opened in the SMS app but not confirmed as sent: both still need the teacher.
  const queuedSms = smsWaiting(store.smsQueue);

  const attendanceTask = (
    <TaskRow
      key="attendance"
      icon={<UserCheck size={20} aria-hidden />}
      title="Attendance"
      status={attStatus}
      done={attDone}
      warn={store.draftChanges > 0}
      action={attAction}
      onAction={() => (att.state === 'no-students' ? onOpenManage() : setMode('attendance'))}
    />
  );
  const mealsTask = mealsTab ? (
    <section key="meals" className="card p-3" aria-label="Mid-day meals">
      <TaskRow
        bare
        icon={<Utensils size={20} aria-hidden />}
        title="Mid-day meals"
        status={meals === null ? 'Meals not entered' : `${meals} meal${meals === 1 ? '' : 's'} recorded`}
        done={meals !== null}
        action={mealsOpen ? 'Close' : meals === null ? 'Enter meals' : 'Change'}
        onAction={() => {
          setMealsText(meals !== null ? String(meals) : '');
          setMealsOpen((o) => !o);
        }}
      />
      {mealsOpen && (
        <form
          className="mt-3 border-t border-slate-100 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (mealsBad || mealsNum === null) return;
            store.saveMeals(mealsNum);
            setMealsOpen(false);
          }}
        >
          <label htmlFor="meals-served" className="text-sm font-bold text-slate-800">
            Meals served on {dateWords}
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <input
              id="meals-served"
              type="number"
              inputMode="numeric"
              min={0}
              value={mealsText}
              onChange={(e) => setMealsText(e.target.value)}
              className="h-12 w-24 rounded-lg border-2 border-slate-300 px-3 text-lg font-bold focus:border-ink"
            />
            <button type="submit" disabled={mealsBad} className="btn-primary min-h-12 flex-1">
              Save meals
            </button>
          </div>
          {att.state === 'done' && mealsText.trim() === '' && (
            <button type="button" onClick={() => setMealsText(String(att.present))} className="chip mt-2 border-slate-300 bg-white text-slate-700">
              Use {att.present} (present today)
            </button>
          )}
          <p className="mt-1.5 text-xs text-slate-500">
            {mealsText.trim() !== '' && mealsBad ? `Enter a whole number from 0 to ${att.roster}.` : 'Enter 0 if no meal was served. Leave it for later if you don’t know yet.'}
          </p>
        </form>
      )}
    </section>
  ) : null;
  // The unfinished job comes first.
  const tasks = attDone && meals === null ? [mealsTask, attendanceTask] : [attendanceTask, mealsTask];

  const more: Array<[React.ReactNode, string, string, () => void]> = [
    [<ClipboardList key="i" size={18} aria-hidden />, 'Marks', 'Say “Ravi Kumar 18 in Maths UT2”, or open the marks sheet', () => onOpenPanel('sheet', 'marks')],
    [<NotebookPen key="i" size={18} aria-hidden />, 'Teaching diary', 'Say “Period 3, fractions”, or open the diary sheet', () => onOpenPanel('sheet', 'diary')],
    [<BookOpen key="i" size={18} aria-hidden />, 'Reading check', 'A child reads aloud; speed and accuracy are saved', () => setMode('reading')],
    [<UsersRound key="i" size={18} aria-hidden />, 'Students and progress', 'Attendance, marks and reading for each child', onOpenStudents],
    [<MessageSquareText key="i" size={18} aria-hidden />, 'Parent messages', queuedSms > 0 ? `${queuedSms} draft${queuedSms === 1 ? '' : 's'} waiting - you send them from your phone` : 'Drafts you send from your own phone', () => onOpenPanel('sms')],
    [<BarChart3 key="i" size={18} aria-hidden />, 'Reports', 'Monthly attendance and summaries', () => onOpenPanel('reports')],
    [<Table2 key="i" size={18} aria-hidden />, 'Full register (Excel view)', 'Every sheet, cell by cell', () => onOpenPanel('sheet')],
  ];

  const working = busy || voice.phase === 'transcribing' || voice.phase === 'requesting';
  /** Which brain answers right now: Gemini/Groq through the key routing, or this phone when offline/keyless. */
  const aiBrain = store.online ? (effectiveGeminiKey() ? 'Gemini' : effectiveGroqKey() ? 'Groq' : null) : null;
  const openTyping = (): void => {
    ++interaction.current;
    voice.cancel();
    setDemo(null);
    setTyping(true);
    window.setTimeout(() => boxRef.current?.focus(), 0);
  };

  return (
    <div className="mx-auto w-full max-w-[480px] space-y-3 p-3 sm:p-4">
      {onBackToOverview && (
        <button type="button" onClick={onBackToOverview} className="btn-ghost min-h-11 px-3">
          <ArrowLeft size={18} aria-hidden />
          School overview
        </button>
      )}

      {/* ── Which class, which day, which brain ────────────── */}
      <section aria-label="Class and date">
        <div className="flex items-center justify-between gap-2">
          <label
            className={`relative flex min-h-12 min-w-0 cursor-pointer items-center gap-2 rounded-xl py-1 pl-3 pr-2.5 ring-2 ring-inset focus-within:outline focus-within:outline-[3px] focus-within:outline-warn ${
              viewingPast ? 'bg-warn-soft text-ink-deep ring-ink-deep' : 'bg-white text-ink ring-ink'
            }`}
          >
            <div className="min-w-0">
              <b className="block truncate text-lg font-bold leading-tight">{cls}</b>
              <span className={`block truncate text-sm leading-tight ${viewingPast ? 'font-semibold text-warn-dark' : 'text-ink-mid'}`}>
                {viewingPast ? `${dateWords} · earlier day` : `${dateWords}, today`}
              </span>
            </div>
            <CalendarDays size={18} className="shrink-0" aria-hidden />
            <input
              id="day-picker"
              type="date"
              value={store.attendanceDate}
              max={todayIso}
              onChange={(e) => e.target.value && e.target.value <= todayIso && store.selectAttendanceDate(e.target.value)}
              onClick={(e) => {
                try {
                  e.currentTarget.showPicker?.();
                } catch {
                  /* the native control still opens on its own */
                }
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label="Register date"
            />
          </label>
          <span
            className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-semibold ${
              aiBrain ? 'bg-ink-soft text-ink' : 'bg-ink-deep text-white'
            }`}
            title={aiBrain ? `Commands are understood by ${aiBrain} through the school server` : 'AI commands require a connection to a configured school server'}
          >
            {aiBrain ? <Cloud size={14} aria-hidden /> : <Smartphone size={14} aria-hidden />}
            {aiBrain ? `AI brain: ${aiBrain}` : 'AI unavailable'}
          </span>
        </div>
        {viewingPast && (
          <div className="mt-2 overflow-hidden rounded-xl" role="status">
            <div className="h-2.5" style={{ background: 'repeating-linear-gradient(-45deg,#F4B000 0 10px,#12143F 10px 20px)' }} aria-hidden />
            <div className="flex flex-wrap items-center gap-2 bg-ink-deep px-4 py-2.5 text-white">
              <div className="min-w-0 flex-1">
                <b className="headline block text-lg text-warn">You are editing an earlier day</b>
                <span className="text-sm">{dateWords}. Today’s register is untouched.</span>
              </div>
              <button type="button" onClick={() => store.selectAttendanceDate(todayIso)} className="btn-amber min-h-11 px-3">
                Back to today
              </button>
            </div>
            <div className="h-2.5" style={{ background: 'repeating-linear-gradient(-45deg,#F4B000 0 10px,#12143F 10px 20px)' }} aria-hidden />
          </div>
        )}
      </section>

      {/* ── Today's register row: the tally ────────────────── */}
      <section
        aria-label="Today's tally"
        className={`grid grid-cols-3 divide-x divide-rule overflow-hidden rounded-xl border-b-4 border-double border-ink-deep ${viewingPast ? 'bg-warn-soft' : 'bg-white'}`}
      >
        {(
          [
            ['Present', att.state === 'done' || att.state === 'partial' ? att.present : null],
            ['Absent', att.state === 'done' || att.state === 'partial' ? att.absent : null],
            ['Meals', meals],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="px-3 pb-2.5 pt-2">
            <span className={`block text-sm ${viewingPast ? 'text-warn-dark' : 'text-ink-mid'}`}>{label}</span>
            {value === null ? (
              <b className="block text-base font-semibold leading-8 text-ink-mid">Not yet</b>
            ) : (
              <b className="headline block text-3xl leading-8">{value}</b>
            )}
          </div>
        ))}
      </section>

      {/* ── Speak or type an update ────────────────────────── */}
      <section className="card p-4" aria-label="Speak or type an update">
        <div className="flex flex-col items-center gap-2.5">
          {(() => {
            const listening = voice.phase === 'listening' || demo !== null;
            // The mic is the only large circle in the app: ink when ready, ringed while it
            // listens, a turning pencil ring while it thinks, dark ink for on-device mode.
            const face = listening
              ? 'bg-ink text-white'
              : working
                ? 'bg-ink-soft text-ink'
                : voice.engine === 'none'
                  ? 'bg-rule text-ink-mid'
                  : aiBrain
                    ? 'bg-ink text-white hover:bg-ink-dark'
                    : 'bg-ink-deep text-white';
            return (
              <button
                type="button"
                onClick={() => {
                  if (voice.engine === 'none') openTyping();
                  else { ++interaction.current; voice.toggle(); }
                }}
                disabled={demo !== null || working}
                aria-pressed={voice.engine === 'none' ? undefined : listening}
                aria-label={listening ? 'Tap when you finish' : voice.engine === 'none' ? 'Type an update' : 'Tap and speak'}
                className={`relative grid h-28 w-28 shrink-0 place-items-center rounded-full transition-colors ${face}`}
              >
                {listening && (
                  <>
                    <span className="absolute -inset-2.5 animate-micRing rounded-full border-[3px] border-ink" aria-hidden />
                    <span className="absolute -inset-2.5 animate-micRing rounded-full border-[3px] border-ink [animation-delay:.75s]" aria-hidden />
                  </>
                )}
                {working && !listening && <span className="absolute -inset-2.5 animate-spinSlow rounded-full border-4 border-dashed border-ink" aria-hidden />}
                {listening ? <Square size={34} aria-hidden /> : voice.engine === 'none' ? <Keyboard size={48} aria-hidden /> : <Mic size={48} strokeWidth={1.8} aria-hidden />}
              </button>
            );
          })()}
          <span className="text-lg font-bold" aria-live="polite">
            {demo ? 'Playing a demo…' : voice.phase === 'listening' ? 'Tap when you finish' : voice.phase === 'requesting' ? 'Waiting for microphone access…' : working ? 'Understanding…' : voice.engine === 'none' ? 'Type an update' : 'Tap and speak'}
          </span>
          <p className="-mt-1.5 text-center text-sm text-ink-mid">
            {voice.phase === 'listening'
              ? 'Speak now. It also stops by itself when you pause.'
              : working
                ? 'Keep this class open while the update is prepared.'
                : voice.engine === 'none'
                  ? store.online ? 'Use the command box or your keyboard’s dictation.' : 'Reconnect to send an AI command. You can enter attendance manually while offline.'
                  : staged
                  ? 'Check the preview below. You can also say “confirm”, “cancel”, or a correction.'
                  : `Try “${example}” or “Class summary”.`}
          </p>
          {voice.engine !== 'none' && canSpeak() && !settings.muted && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
              <input type="checkbox" checked={listenForReply} className="h-4 w-4 accent-current" onChange={(e) => {
                ++interaction.current;
                setListenForReply(e.target.checked);
                if (!e.target.checked) voice.cancel();
              }} />
              Listen for my reply after the preview
            </label>
          )}
          {!typing && voice.engine !== 'none' && voice.phase !== 'listening' && !demo && (
            <button
              type="button"
              onClick={openTyping}
              className="flex h-12 w-full items-center gap-2.5 rounded-xl bg-white px-3.5 text-left text-base text-ink-mid ring-2 ring-inset ring-rule"
            >
              <Keyboard size={20} aria-hidden />
              Or type a command
            </button>
          )}
        </div>
        {voice.interim && <p className="mt-2 text-center text-xl font-semibold leading-tight">{voice.interim}</p>}
        {(demo?.shown || heard) && (
          <div className="mt-2.5 flex flex-col items-end gap-1">
            <div className="max-w-[90%] rounded-2xl rounded-br-[4px] bg-ink px-3.5 py-2.5 text-white">
              <small className="block text-[13px] opacity-85">You said</small>
              <p className="text-base font-semibold leading-snug">{demo?.shown ?? heard?.text}</p>
            </div>
            {heard && !demo && (
              <button
                type="button"
                className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-bold text-ink hover:bg-ink-soft"
                onClick={() => {
                  setTranscript(heard.text);
                  openTyping();
                }}
              >
                <Pencil size={14} aria-hidden />
                Edit
              </button>
            )}
          </div>
        )}
        {voice.error && (
          <div className="mt-2 rounded-lg border-2 border-danger/40 bg-danger-soft p-3" role="alert">
            <p className="flex items-start gap-2 text-sm font-semibold text-red-900">
              <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
              {voice.error}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={openTyping} className="btn-ghost min-h-11">
                <Keyboard size={16} aria-hidden />
                Type instead
              </button>
              <button type="button" onClick={() => setMode('attendance')} className="btn-ghost min-h-11">
                <UserCheck size={16} aria-hidden />
                Take attendance
              </button>
            </div>
          </div>
        )}
        {typing && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <label htmlFor="transcript" className="text-sm font-bold text-slate-800">
              Type or correct your update
            </label>
            <textarea
              id="transcript"
              ref={boxRef}
              value={transcript}
              onChange={(e) => {
                ++interaction.current;
                setDemo(null);
                voice.cancel();
                const next = e.target.value;
                const added = next.length - transcriptRef.current.length;
                confidence.current = null;
                setTranscript(next);
                cancelAutoRun();
                if (settings.autoRun && (added >= DICTATION_BURST_CHARS || isDictatedReply(next, added))) {
                  autoTimer.current = window.setTimeout(() => submitRef.current(transcriptRef.current, null, 'typed'), AUTO_RUN_DELAY_MS);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  run();
                }
              }}
              rows={2}
              placeholder={example}
              className="mt-1 w-full rounded-lg border-2 border-slate-300 p-3 text-base leading-relaxed focus:border-ink"
            />
            <button type="button" onClick={run} disabled={working || transcript.trim() === ''} className="btn-primary mt-2 min-h-12 w-full">
              {working ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}
              {working ? 'Working…' : 'Review changes'}
            </button>
          </div>
        )}
      </section>

      {banner && (
        <div
          role="alert"
          className={`flex animate-slideUp items-start gap-3 rounded-xl border-2 p-3 ${
            banner.tone === 'amber' ? 'border-warn bg-warn-soft text-amber-900' : 'border-slate-300 bg-white text-slate-700'
          }`}
        >
          {banner.tone === 'amber' ? (
            <TriangleAlert size={22} className="mt-0.5 shrink-0 text-warn" aria-hidden />
          ) : (
            <Info size={22} className="mt-0.5 shrink-0 text-slate-500" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">{banner.title}</p>
            <p className="text-sm">{banner.text}</p>
            {banner.tone === 'amber' && !staged && (
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={openTyping} className="btn-ghost min-h-11">
                  <Keyboard size={16} aria-hidden />
                  Type instead
                </button>
                <button type="button" onClick={() => setMode('attendance')} className="btn-ghost min-h-11">
                  <UserCheck size={16} aria-hidden />
                  Take attendance
                </button>
              </div>
            )}
            {store.lastTrace.length > 0 && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-semibold underline">Details for troubleshooting</summary>
                <div className="mt-1 rounded-lg bg-white/70 p-2">
                  <TraceList steps={store.lastTrace} />
                </div>
              </details>
            )}
          </div>
          <button
            type="button"
            onClick={() => store.setBanner(null)}
            className="-mr-1 -mt-1 inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lg hover:bg-black/5"
          >
            <X size={18} aria-hidden />
            <span className="sr-only">Dismiss</span>
          </button>
        </div>
      )}

      {/* ── Review: nothing is written until Save changes ──── */}
      <div ref={cardRef}>
        {staged && plan && (
          <DiffCard
            staged={staged}
            plan={plan}
            dateLabel={`${cls} · ${dateLabel}`}
            viewingPast={viewingPast}
            onFix={store.applyPlanFix}
            onSmsEdit={store.updateSmsEdit}
            onConfirm={store.confirmStaged}
            onDiscard={() => store.discardStaged()}
            onAnswerQuestion={store.answerQuestion}
            onEditTranscript={() => {
              setTranscript(staged.transcript.split(' → ').pop() ?? staged.transcript);
              openTyping();
            }}
            trace={store.trace}
            extraBlockers={extraBlockers}
            extraChanges={extraChanges}
          />
        )}
        {staged &&
          store.extraPlans.map((e) => (
            <div key={e.label} className="mt-3">
              <ClassPlanCard label={e.label} staged={e.staged} plan={e.plan} onFix={(fix) => store.applyExtraFix(e.label, fix)} />
            </div>
          ))}
      </div>

      {lastCommit && !staged && !store.storageProblem && (
        <section className="flex items-center gap-2 rounded-xl border border-confirm/40 bg-confirm-soft px-3 py-2" aria-label="Last saved">
          <Check size={18} className="shrink-0 text-confirm-dark" aria-hidden />
          <p className="min-w-0 flex-1 text-sm text-slate-800">
            <span className="font-bold">Saved on this phone</span> · {shortTime(lastCommit.at)}
            <span className="block truncate text-slate-600">{lastCommit.summary}</span>
          </p>
          <button type="button" onClick={store.undoLast} className="btn-ghost min-h-11 shrink-0 px-3">
            <Undo2 size={16} aria-hidden />
            Undo
          </button>
        </section>
      )}

      {!hasStudents && <SetupWizard store={store} onOpenManage={onOpenManage} />}

      {/* ── Today's daily jobs ─────────────────────────────── */}
      {hasStudents && tasks}

      {!staged && <RiskCard store={store} onOpenProfile={onOpenProfile} />}

      {/* ── Everything else, one labelled place ─────────────── */}
      <section className="card overflow-hidden" aria-label="More">
        <h3 className="border-b border-slate-100 px-3 py-2 text-sm font-bold text-slate-700">More</h3>
        <ul className="divide-y divide-slate-100">
          {more.map(([icon, label, hint, go]) => (
            <li key={label}>
              <button type="button" onClick={go} className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50">
                <span className="shrink-0 text-ink">{icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-900">{label}</span>
                  <span className="block truncate text-xs text-slate-500">{hint}</span>
                </span>
                <ChevronRight size={16} className="shrink-0 text-slate-400" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* ── Demo and troubleshooting: out of the teacher's way ─ */}
      <details className="rounded-xl border border-slate-200 bg-white p-3" open={demo !== null}>
        <summary className="flex min-h-11 cursor-pointer select-none items-center text-sm font-semibold text-slate-600">Demo and troubleshooting</summary>
        <div className="mt-3 space-y-4">
          <div className="text-xs text-slate-600">
            <p>
              <span className="font-semibold">Speech-to-text:</span>{' '}
              {voice.engine === 'sarvam'
                ? 'Sarvam AI (online)'
                : voice.engine === 'browser'
                  ? 'this browser’s speech recognition'
                  : 'not available in this browser'}
            </p>
            {heardBadge && <p>Last update: {heardBadge}</p>}
            <p className="mt-1">With an online speech or AI service, the audio or the words you say are sent to that service. Phone numbers and marks in the register are not.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => store.updateSettings({ muted: !settings.muted })}
              aria-pressed={!settings.muted}
              className="chip border-slate-300 bg-white text-slate-700"
            >
              {settings.muted ? <VolumeX size={14} aria-hidden /> : <Volume2 size={14} aria-hidden />}
              {settings.muted ? 'Spoken replies off' : 'Spoken replies on'}
            </button>
            <button
              type="button"
              onClick={() => store.updateSettings({ online: !settings.online })}
              aria-pressed={!settings.online}
              className="chip border-slate-300 bg-white text-slate-700"
            >
              {settings.online ? <Wifi size={14} aria-hidden /> : <WifiOff size={14} aria-hidden />}
              {settings.online ? 'Try it offline (until reload)' : 'Offline for this test - go online'}
            </button>
            <button
              type="button"
              onClick={() => store.updateSettings({ autoRun: !settings.autoRun })}
              aria-pressed={settings.autoRun}
              className={`chip ${settings.autoRun ? 'border-ink bg-ink-soft text-ink' : 'border-slate-300 bg-white text-slate-600'}`}
              title="Run automatically when a dictation app finishes typing into the box"
            >
              <Zap size={14} aria-hidden />
              {settings.autoRun ? 'Dictation auto-run on' : 'Dictation auto-run off'}
            </button>
          </div>
          <div>
            <p className="label mb-2">Scripted demos · no mic needed</p>
            {workbook.classLabel !== '6A' && <p className="mb-2 text-xs text-slate-500">The scripted demos are written for Class 6A.</p>}
            <div className="grid grid-cols-2 gap-2">
              {DEMO_SCENARIOS.filter((sc) =>
                sc.id === 'noisy' ? true : workbook.classLabel === '6A' && (sc.id !== 'multi-grade' || store.visibleClasses.some((c) => c.label === '3B')),
              ).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  disabled={demo !== null || busy || voice.phase !== 'idle'}
                  onClick={() => void playDemo(sc)}
                  className={`flex flex-col items-start rounded-xl border-2 px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${
                    demo?.id === sc.id ? 'border-danger bg-danger-soft' : 'border-slate-200 bg-white hover:border-ink hover:bg-ink-soft/40'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                    <Play size={14} aria-hidden />
                    {sc.label}
                  </span>
                  <span className="text-xs text-slate-600">{sc.hint}</span>
                </button>
              ))}
            </div>
          </div>
          <NoiseMeter level={voice.level} recording={voice.phase === 'listening'} last={voice.lastMeta?.signal ?? null} />
        </div>
      </details>
    </div>
  );
}

/** One daily job: what state it is in, and the one next action. */
function TaskRow({
  icon,
  title,
  status,
  done,
  warn = false,
  action,
  onAction,
  bare = false,
}: {
  icon: React.ReactNode;
  title: string;
  status: string;
  done: boolean;
  warn?: boolean;
  action: string;
  onAction: () => void;
  bare?: boolean;
}) {
  const row = (
    <div className="flex items-center gap-3">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${done ? 'bg-confirm-soft text-confirm-dark' : warn ? 'bg-warn-soft text-amber-900' : 'bg-slate-100 text-slate-600'}`}>
        {done ? <Check size={20} aria-hidden /> : icon}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-bold leading-tight text-slate-900">{title}</h3>
        <p className={`text-sm ${done ? 'text-confirm-dark' : warn ? 'font-semibold text-amber-900' : 'text-slate-600'}`}>{status}</p>
      </div>
      <button type="button" onClick={onAction} className={`btn min-h-12 shrink-0 border-2 bg-white px-3 ${done ? 'border-slate-300 text-slate-700' : 'border-ink text-ink hover:bg-ink-soft'}`}>
        {action}
      </button>
    </div>
  );
  return bare ? row : <section className="card p-3" aria-label={title}>{row}</section>;
}
