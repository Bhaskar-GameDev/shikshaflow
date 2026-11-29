import { useEffect, useRef, useState } from 'react';
import { Info, LoaderCircle, Mic, Pencil, Play, Sparkles, Square, TriangleAlert, Undo2, Volume2, VolumeX, X, Zap } from 'lucide-react';
import { DEMO_SCENARIOS, type DemoScenario } from '../data/demoScenarios';
import { useNoiseMeter } from '../hooks/useNoiseMeter';
import { shortTime } from '../lib/dates';
import type { ShikshaStore } from '../store/useShikshaStore';
import { useVoice, type HeardMeta } from '../voice/useVoice';
import { DiffCard } from './DiffCard';
import { NoiseMeter } from './NoiseMeter';
import { SetupWizard } from './SetupWizard';

/** One input event that adds this many characters is a dictation app (Wispr Flow desktop) or a paste, not typing. */
const DICTATION_BURST_CHARS = 8;
/** Quiet time after a burst before the agent runs, so a multi-part dictation can finish landing. */
const AUTO_RUN_DELAY_MS = 1200;

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** The one screen: tap the mic, speak, check the card, confirm. */
export function VoiceHub({ store, onOpenManage }: { store: ShikshaStore; onOpenManage: () => void }) {
  const { settings, staged, plan, banner, busy, undoStack, workbook } = store;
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
    if (store.answerByVoice(said)) return;
    void store.runAgent(said, { noiseDb: db, confidence: conf });
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  const voice = useVoice({
    wisprKey: settings.wisprKey,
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
    return 'Browser speech (mock mode)';
  })();

  return (
    <div className="mx-auto w-full max-w-[480px] space-y-3 p-3 sm:p-4">
      {/* ── Mic ─────────────────────────────────────────────── */}
      <section className="card flex flex-col items-center p-5" aria-label="Voice input">
        <div className="mb-3 flex w-full items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
              voice.engine === 'wispr' ? 'bg-confirm-soft text-confirm-dark' : 'bg-warn-soft text-amber-900'
            }`}
            title={voice.engine === 'wispr' ? 'Speech is transcribed by the Wispr Flow API' : 'No Wispr Flow key yet - the mic uses browser speech'}
          >
            <Sparkles size={13} aria-hidden />
            {voice.engine === 'wispr' ? 'Wispr Flow API' : 'Mock mode · add Wispr key'}
          </span>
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
        <div className="mt-4 w-full">
          <NoiseMeter db={db} noisy={settings.noisy} onToggleNoisy={() => store.updateSettings({ noisy: !settings.noisy })} />
        </div>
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
          />
        )}
      </div>

      {/* ── One-tap demos ───────────────────────────────────── */}
      <section className="card p-4" aria-label="Demo scenarios">
        <p className="label mb-2">Try it · no mic needed</p>
        <div className="grid grid-cols-2 gap-2">
          {DEMO_SCENARIOS.map((s) => (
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
      </section>

      {/* ── Type or dictate (Wispr Flow desktop app types here) ─ */}
      <section className="card p-4" aria-label="Type or dictate">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="transcript" className="label">
            Or type · Wispr Flow app dictates here
          </label>
          <button
            type="button"
            onClick={() => store.updateSettings({ autoRun: !settings.autoRun })}
            aria-pressed={settings.autoRun}
            className={`chip ${settings.autoRun ? 'border-ink bg-ink-soft text-ink' : 'border-slate-300 bg-white text-slate-600'}`}
            title="Run the agent automatically when a dictation app finishes typing"
          >
            <Zap size={14} aria-hidden />
            {settings.autoRun ? 'Auto-run on' : 'Auto-run off'}
          </button>
        </div>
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
          placeholder="e.g. “Ravi absent, 39 present, MDM 39” - press Enter"
          className="mt-1 w-full rounded-lg border-2 border-slate-300 p-3 text-base leading-relaxed focus:border-ink"
        />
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
          <button type="button" onClick={store.undoLast} className="btn-danger-outline min-h-10 shrink-0 px-3 text-xs">
            <Undo2 size={16} aria-hidden />
            Undo
          </button>
        </section>
      )}
    </div>
  );
}
