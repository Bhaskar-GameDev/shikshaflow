import { useEffect, useRef, useState } from 'react';
import { BookOpen, CalendarDays, UserCheck, Info, LoaderCircle, Mic, Pencil, Play, Square, TriangleAlert, Undo2, Volume2, VolumeX, X, Zap } from 'lucide-react';
import { matchName, rosterKey } from '../agent';
import { DEMO_SCENARIOS, type DemoScenario } from '../data/demoScenarios';
import { useNoiseMeter } from '../hooks/useNoiseMeter';
import { shortTime, toDisplayDate, toISODate } from '../lib/dates';
import type { ShikshaStore } from '../store/useShikshaStore';
import { useVoice, type HeardMeta } from '../voice/useVoice';
import { effectiveGroqKey, effectiveSarvamKey } from '../types';
import { AttendanceScreen } from './AttendanceScreen';
import { ClassPlanCard } from './ClassPlanCard';
import { DiffCard, TraceList } from './DiffCard';
import { ReadingCheck, type ReadingPreset } from './ReadingCheck';
import { RiskCard } from './RiskCard';
import { NoiseMeter } from './NoiseMeter';
import { SetupWizard } from './SetupWizard';

/** One input event that adds this many characters is a dictation app (Wispr Flow desktop) or a paste, not typing. */
/** Tappable examples on the Speak tab: each one runs like a spoken command (still needs Confirm). */
const TRY_SAYING = ['Ravi Teja aur Sita absent', 'MDM 38', 'UT2 Maths: Priya 18, Arjun 15', 'Period 3: Fractions, 38 present'];
const DICTATION_BURST_CHARS = 8;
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
    student: m?.kind === 'resolved' ? m.entry.name : (names[0] ?? ''),
    level: level === 1 || level === 3 ? level : 2,
  };
}

/** The one screen: tap the mic, speak, check the card, confirm. */
export function VoiceHub({
  store,
  onOpenManage,
  onOpenProfile,
  readingRequest,
}: {
  store: ShikshaStore;
  onOpenManage: () => void;
  onOpenProfile: (name: string) => void;
  /** Set by "New reading check" in a profile; the nonce re-triggers for the same student. */
  readingRequest: (ReadingPreset & { nonce: number }) | null;
}) {
  const { settings, staged, plan, banner, busy, undoStack, workbook } = store;
  type Mode = 'attendance' | 'admin' | 'reading';
  const [mode, setModeState] = useState<Mode>(() => {
    try {
      const saved = window.localStorage.getItem('shikshaflow.homeTab.v1');
      if (saved === 'attendance' || saved === 'admin' || saved === 'reading') return saved;
    } catch {
      /* storage blocked: use the default */
    }
    return 'attendance';
  });
  const setMode = (m: Mode): void => {
    setModeState(m);
    try {
      window.localStorage.setItem('shikshaflow.homeTab.v1', m);
    } catch {
      /* remembering the tab is only a convenience */
    }
  };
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

  const hasStudents = workbook.sheets[0]?.rows.length > 0;

  const cancelAutoRun = (): void => {
    if (autoTimer.current !== null) window.clearTimeout(autoTimer.current);
    autoTimer.current = null;
  };

  /** An answer to the card's open question, a control word, or a new command. */
  const submit = (text: string, conf: number | null, meta: HeardMeta | 'demo' | 'typed'): void => {
    cancelAutoRun();
    const said = text.trim();
    if (!said || store.busy) return;
    confidence.current = null;
    setTranscript('');
    setHeard({ text: said, meta });
    const reading = parseReadingCommand(said, store.workbook.sheets[0]?.rows.map((r) => String(r.Student_Name ?? '').trim()).filter(Boolean) ?? []);
    if (reading) {
      setReadingPreset(reading);
      setMode('reading');
      return;
    }
    if (store.answerByVoice(said)) return;
    void store.runAgent(said, { noiseDb: db, confidence: conf });
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  const voice = useVoice({
    wisprKey: settings.wisprKey,
    sarvamKey: effectiveSarvamKey(settings),
    groqKey: effectiveGroqKey(settings),
    online: store.online,
    micLang: settings.micLang,
    onText: (text, meta) => submitRef.current(text, meta.confidence, meta),
  });
  const db = useNoiseMeter(settings.noisy, voice.phase === 'listening' || demo?.phase === 'listening');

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
    if (demo || busy) return;
    if (settings.noisy !== s.noisy) store.updateSettings({ noisy: s.noisy });
    setHeard(null);
    setDemo({ id: s.id, phase: 'listening', shown: '' });
    await wait(900);
    const words = s.transcript.split(' ');
    for (let i = 1; i <= words.length; i++) {
      setDemo({ id: s.id, phase: 'speaking', shown: words.slice(0, i).join(' ') });
      await wait(Math.max(45, 1400 / words.length));
    }
    await wait(350);
    setDemo(null);
    submitRef.current(s.transcript, null, 'demo');
  };

  const run = (): void => submit(transcript, confidence.current, 'typed');
  const lastCommit = undoStack[undoStack.length - 1];
  const listening = voice.phase === 'listening' || demo !== null;
  const ring = voice.phase === 'listening' ? 1 + voice.level * 0.6 : 1;

  const status =
    demo?.phase === 'listening'
      ? 'Listening… (demo)'
      : demo
        ? 'Hearing the teacher… (demo)'
        : voice.phase === 'listening'
          ? 'Listening… tap to stop'
          : voice.phase === 'transcribing'
            ? 'Wispr Flow is transcribing…'
            : busy
              ? 'Understanding…'
              : staged
                ? 'Say “confirm”, “cancel”, or answer the question'
                : 'Tap and speak';

  const heardBadge = (() => {
    if (!heard) return null;
    const m = heard.meta;
    if (m === 'demo') return 'Demo script';
    if (m === 'typed') return 'Typed / dictated';
    if (m.engine === 'wispr') {
      const secs = m.latencyMs !== null ? ` · ${(m.latencyMs / 1000).toFixed(2)}s` : '';
      return `Transcribed by Wispr Flow${secs}${m.path === 'rest' ? ' · REST' : ''}`;
    }
    if (m.engine === 'sarvam') {
      const secs = m.latencyMs !== null ? ` · ${(m.latencyMs / 1000).toFixed(2)}s` : '';
      return `Transcribed by Sarvam AI${secs}`;
    }
    if (m.engine === 'groq') {
      const secs = m.latencyMs !== null ? ` · ${(m.latencyMs / 1000).toFixed(2)}s` : '';
      return `Transcribed by Groq Whisper${secs}${m.fallbackFrom ? ' · Sarvam failed, used backup' : ''}`;
    }
    return "Heard by this phone's speech";
  })();

  const extraBlockers = store.extraPlans.reduce((n, e) => n + e.plan.blockers, 0);
  const extraChanges = store.extraPlans.some((e) => e.plan.mutations.length + e.plan.smsDrafts.length > 0);

  const modeTabs = (
    <div
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 gap-1 border-t border-slate-200 bg-white px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_-2px_8px_rgba(0,0,0,0.06)] lg:static lg:rounded-xl lg:border-0 lg:p-1 lg:shadow-sm"
      role="tablist"
      aria-label="Mode"
    >
      {(
        [
          ['attendance', 'Attendance', <UserCheck key="t" size={20} aria-hidden />],
          ['admin', 'Speak', <Mic key="a" size={20} aria-hidden />],
          ['reading', 'Reading', <BookOpen key="r" size={20} aria-hidden />],
        ] as const
      ).map(([id, label, icon]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={mode === id}
          onClick={() => setMode(id)}
          className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-bold lg:min-h-11 lg:flex-row lg:gap-1.5 lg:text-sm ${mode === id ? 'bg-ink text-white' : 'text-slate-600 hover:bg-slate-100'}`}
        >
          {icon}
          {label}
        </button>
      ))}
    </div>
  );

  if (mode === 'reading') {
    return (
      <div className="mx-auto w-full max-w-[480px] space-y-3 p-3 pb-24 sm:p-4 sm:pb-24 lg:pb-4">
        {modeTabs}
        <ReadingCheck store={store} preset={readingPreset} onOpenProfile={onOpenProfile} />
      </div>
    );
  }

  const todayIso = toISODate(new Date());
  const viewingPast = store.attendanceDate !== todayIso;
  const [vy, vm, vd] = store.attendanceDate.split('-').map(Number);
  const shownDate = toDisplayDate(new Date(vy, vm - 1, vd));
  const dayBar = (
    <div
      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${
        viewingPast ? 'border-warn bg-warn-soft text-amber-900' : 'border-slate-200 bg-white text-slate-700'
      }`}
      role={viewingPast ? 'status' : undefined}
    >
      <CalendarDays size={16} className="shrink-0" aria-hidden />
      <label htmlFor="day-picker" className="min-w-0 flex-1 truncate font-semibold">
        {viewingPast ? `Saving to ${shownDate} (past day)` : `Today · ${shownDate}`}
      </label>
      <input
        id="day-picker"
        type="date"
        value={store.attendanceDate}
        max={todayIso}
        onChange={(e) => e.target.value && e.target.value <= todayIso && store.selectAttendanceDate(e.target.value)}
        className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800"
        aria-label="Change the day you are filling in"
      />
      {viewingPast && (
        <button type="button" onClick={() => store.selectAttendanceDate(todayIso)} className="btn-amber h-9 px-2 text-xs">
          Today
        </button>
      )}
    </div>
  );

  if (mode === 'attendance') {
    return (
      <div className="mx-auto w-full max-w-[480px] space-y-3 p-3 pb-24 sm:p-4 sm:pb-24 lg:pb-4">
        {modeTabs}
        {dayBar}
        <AttendanceScreen store={store} onSpeak={() => setMode('admin')} onOpenManage={onOpenManage} />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[480px] space-y-3 p-3 pb-24 sm:p-4 sm:pb-24 lg:pb-4">
      {modeTabs}
      {dayBar}
      {/* ── Mic ─────────────────────────────────────────────── */}
      <section className="card flex flex-col items-center p-5" aria-label="Voice input">
        <div className="mb-3 flex w-full items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-800">Speak your update</span>
          <button
            type="button"
            onClick={() => store.updateSettings({ muted: !settings.muted })}
            aria-pressed={settings.muted}
            className="btn-ghost min-h-9 px-2.5 text-xs"
          >
            {settings.muted ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
            {settings.muted ? 'Muted' : 'Voice on'}
          </button>
        </div>

        <button
          type="button"
          onClick={voice.toggle}
          disabled={voice.engine === 'none' || voice.phase === 'transcribing' || demo !== null}
          aria-pressed={voice.phase === 'listening'}
          className={`relative flex h-36 w-36 items-center justify-center rounded-full text-white shadow-xl transition-all disabled:cursor-not-allowed ${
            listening ? 'bg-danger' : voice.phase === 'transcribing' ? 'bg-ink/70' : 'bg-ink hover:bg-ink-dark'
          } ${voice.engine === 'none' ? 'bg-slate-400' : ''}`}
          style={{ transform: `scale(${ring})` }}
        >
          {listening && <span className="absolute inset-0 animate-micRing rounded-full bg-danger" aria-hidden />}
          <span className="relative">
            {voice.phase === 'transcribing' ? (
              <LoaderCircle size={52} className="animate-spin" aria-hidden />
            ) : voice.phase === 'listening' ? (
              <Square size={48} aria-hidden />
            ) : (
              <Mic size={60} aria-hidden />
            )}
          </span>
          <span className="sr-only">{voice.phase === 'listening' ? 'Stop listening' : 'Tap to speak'}</span>
        </button>
        <p className="mt-4 text-center text-base font-bold text-slate-800" aria-live="polite">
          {status}
        </p>

        {(demo?.shown || heard) && (
          <div className="mt-3 w-full rounded-2xl rounded-tl-sm bg-slate-100 px-4 py-3">
            <p className="text-base leading-relaxed text-slate-800">“{demo?.shown ?? heard?.text}”</p>
            {!demo && heardBadge && <p className="mt-1 text-xs font-semibold text-slate-500">{heardBadge}</p>}
          </div>
        )}
        {voice.interim && <p className="mt-2 text-center text-sm italic text-slate-500">{voice.interim}</p>}
        {voice.error && (
          <p className="mt-3 flex w-full items-start gap-2 rounded-lg bg-danger-soft p-2 text-xs font-medium text-red-900" role="alert">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            {voice.error}
          </p>
        )}
        {!heard && !demo && voice.phase === 'idle' && !voice.error && (
          <div className="mt-4 w-full">
            <p className="mb-2 text-center text-xs font-bold uppercase tracking-wide text-slate-500">Try saying · tap one to try it</p>
            <div className="flex flex-wrap justify-center gap-2">
              {TRY_SAYING.map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={busy}
                  onClick={() => submitRef.current(t, null, 'typed')}
                  className="rounded-full border-2 border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-ink hover:text-ink"
                >
                  “{t}”
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="mt-3 text-center text-[11px] text-slate-400">
          {voice.engine === 'wispr'
            ? 'Voice: Wispr Flow'
            : voice.engine === 'sarvam'
              ? 'Voice: Sarvam AI'
              : voice.engine === 'groq'
                ? 'Voice: Groq Whisper'
                : voice.engine === 'browser'
                  ? 'Voice: this phone (offline)'
                  : 'Voice is not available in this browser - type below'}
        </p>
      </section>

      {!hasStudents && <SetupWizard store={store} onOpenManage={onOpenManage} />}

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
            {store.lastTrace.length > 0 && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-semibold underline">How this was handled</summary>
                <div className="mt-1 rounded-lg bg-white/70 p-2">
                  <TraceList steps={store.lastTrace} />
                </div>
              </details>
            )}
            {banner.offerNoiseOff && settings.noisy && (
              <button
                type="button"
                className="btn-amber mt-2"
                onClick={() => {
                  store.updateSettings({ noisy: false });
                  store.setBanner(null);
                }}
              >
                Classroom is quiet now - turn noise off
              </button>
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

      {/* ── Result card ─────────────────────────────────────── */}
      <div ref={cardRef}>
        {staged && plan && (
          <DiffCard
            staged={staged}
            plan={plan}
            onFix={store.applyPlanFix}
            onSmsEdit={store.updateSmsEdit}
            onConfirm={store.confirmStaged}
            onDiscard={() => store.discardStaged()}
            onAnswerQuestion={store.answerQuestion}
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

      {!staged && <RiskCard store={store} onOpenProfile={onOpenProfile} />}

      {/* ── Type or dictate (Wispr Flow desktop app types here) ─ */}
      <section className="card p-4" aria-label="Type or dictate">
        <label htmlFor="transcript" className="text-sm font-bold text-slate-800">
          Or type it
        </label>
        <textarea
          id="transcript"
          ref={boxRef}
          value={transcript}
          onChange={(e) => {
            const next = e.target.value;
            const added = next.length - transcriptRef.current.length;
            confidence.current = null;
            setTranscript(next);
            cancelAutoRun();
            if (settings.autoRun && added >= DICTATION_BURST_CHARS) {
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
          placeholder="e.g. Ravi absent, MDM 39"
          className="mt-1 w-full rounded-lg border-2 border-slate-300 p-3 text-base leading-relaxed focus:border-ink"
        />
        <button type="button" onClick={run} disabled={busy || transcript.trim() === ''} className="btn-primary mt-2 min-h-12 w-full">
          {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : <Play size={18} aria-hidden />}
          {busy ? 'Checking…' : 'Check it'}
        </button>
        {heard && transcript === '' && heard.meta !== 'demo' && (
          <button
            type="button"
            className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-ink hover:underline"
            onClick={() => {
              setTranscript(heard.text);
              boxRef.current?.focus();
            }}
          >
            <Pencil size={12} aria-hidden />
            Edit last command
          </button>
        )}
      </section>

      {lastCommit && (
        <section className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm shadow-sm" aria-label="Undo">
          <p className="min-w-0 truncate text-slate-600">
            Last saved: {lastCommit.summary} · {shortTime(lastCommit.at)}
          </p>
          <button type="button" onClick={store.undoLast} className="btn-danger-outline min-h-11 shrink-0 px-3 text-sm">
            <Undo2 size={16} aria-hidden />
            Undo
          </button>
        </section>
      )}

      {/* ── Demo tools: kept out of the teacher's way ─────────── */}
      <details className="card p-4" open={demo !== null || settings.noisy}>
        <summary className="cursor-pointer select-none text-sm font-bold text-slate-700">Demo tools</summary>
        <div className="mt-3 space-y-4">
      {/* ── One-tap demos ───────────────────────────────────── */}
        <div>
        <p className="label mb-2">Play a scripted demo · no mic needed</p>
        {workbook.classLabel !== '6A' && <p className="mb-2 text-xs text-slate-500">The scripted demos are written for Class 6A.</p>}
        <div className="grid grid-cols-2 gap-2">
          {DEMO_SCENARIOS.filter((s) =>
            s.id === 'noisy'
              ? true
              : workbook.classLabel === '6A' && (s.id !== 'multi-grade' || store.visibleClasses.some((c) => c.label === '3B')),
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={demo !== null || busy}
              onClick={() => void playDemo(s)}
              className={`flex flex-col items-start rounded-xl border-2 px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${
                demo?.id === s.id ? 'border-danger bg-danger-soft' : 'border-slate-200 bg-white hover:border-ink hover:bg-ink-soft/40'
              }`}
            >
              <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <Play size={14} aria-hidden />
                {s.label}
              </span>
              <span className="text-xs text-slate-600">{s.hint}</span>
            </button>
          ))}
        </div>
        </div>

          <NoiseMeter db={db} noisy={settings.noisy} onToggleNoisy={() => store.updateSettings({ noisy: !settings.noisy })} />
          <button
            type="button"
            onClick={() => store.updateSettings({ autoRun: !settings.autoRun })}
            aria-pressed={settings.autoRun}
            className={`chip ${settings.autoRun ? 'border-ink bg-ink-soft text-ink' : 'border-slate-300 bg-white text-slate-600'}`}
            title="Run automatically when a dictation app (Wispr Flow) finishes typing into the box"
          >
            <Zap size={14} aria-hidden />
            {settings.autoRun ? 'Dictation auto-run on' : 'Dictation auto-run off'}
          </button>
        </div>
      </details>
    </div>
  );
}
