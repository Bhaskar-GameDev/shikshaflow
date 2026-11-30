import { useEffect, useRef, useState } from 'react';
import { Eraser, Info, LoaderCircle, Mic, Play, Square, TriangleAlert, Undo2, Volume2, VolumeX, X } from 'lucide-react';
import { detectCommand } from '../agent';
import { useNoiseMeter } from '../hooks/useNoiseMeter';
import { useGroqRecorder } from '../hooks/useGroqRecorder';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { shortTime } from '../lib/dates';
import type { ShikshaStore } from '../store/useShikshaStore';
import { effectiveGroqKey } from '../types';
import { AgentTrace } from './AgentTrace';
import { DiffCard } from './DiffCard';
import { NoiseMeter } from './NoiseMeter';
import { SetupWizard } from './SetupWizard';

/** Left column: speak or dictate, run the agent, review the staged diff, confirm or undo. */
export function VoiceHub({ store, onOpenManage }: { store: ShikshaStore; onOpenManage: () => void }) {
  const { settings, staged, plan, banner, busy, undoStack, workbook } = store;
  const [transcript, setTranscript] = useState('');
  /** Confidence of the last mic utterance; cleared as soon as the teacher edits the text by hand. */
  const confidence = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;

  // Show setup wizard when there are no students yet (empty register)
  const hasStudents = workbook.sheets[0]?.rows.length > 0;

  const onFinal = (text: string, conf: number): void => {
    if (!text) return;
    // Spoken control words act immediately: "Confirm", "Undo", "Cancel".
    if (detectCommand(text)) {
      void store.runAgent(text, { noiseDb: db, confidence: conf });
      return;
    }
    confidence.current = conf > 0 ? conf : null;
    setTranscript(`${transcriptRef.current} ${text}`.trim());
  };
  // With a Groq key (and internet) speech goes to Groq Whisper; otherwise the browser's own recognizer.
  const groqKey = effectiveGroqKey(settings);
  const useGroqStt = groqKey !== '' && store.online;
  const browserMic = useSpeechRecognition(settings.micLang, onFinal);
  const groqMic = useGroqRecorder(groqKey, settings.micLang, onFinal);
  const mic = useGroqStt && groqMic.supported ? groqMic : browserMic;
  const transcribing = mic === groqMic && groqMic.transcribing;
  const db = useNoiseMeter(settings.noisy, mic.listening);

  useEffect(() => {
    if (staged) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [staged?.id]);

  const run = (): void => {
    void store.runAgent(transcript, { noiseDb: db, confidence: confidence.current });
  };

  const lastCommit = undoStack[undoStack.length - 1];

  return (
    <div className="space-y-3 p-3 sm:p-4">
      <section className="card p-4" aria-label="Voice agent hub">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">Voice Agent Hub</h2>
          <button
            type="button"
            onClick={() => store.updateSettings({ muted: !settings.muted })}
            aria-pressed={settings.muted}
            className="btn-ghost"
            title={settings.muted ? 'Spoken confirmations are muted' : 'Spoken confirmations are on'}
          >
            {settings.muted ? <VolumeX size={18} aria-hidden /> : <Volume2 size={18} aria-hidden />}
            {settings.muted ? 'Voice muted' : 'Voice on'}
          </button>
        </div>

        <div className="flex items-start gap-4">
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={mic.toggle}
              disabled={!mic.supported || transcribing}
              aria-pressed={mic.listening}
              className={`relative flex h-24 w-24 items-center justify-center rounded-full text-white shadow-lg transition-colors disabled:cursor-not-allowed disabled:bg-slate-400 ${
                mic.listening ? 'bg-danger hover:bg-danger-dark' : 'bg-ink hover:bg-ink-dark'
              }`}
            >
              {mic.listening && <span className="absolute inset-0 animate-micRing rounded-full bg-danger" aria-hidden />}
              <span className="relative">
                {transcribing ? (
                  <LoaderCircle size={36} className="animate-spin" aria-hidden />
                ) : mic.listening ? (
                  <Square size={34} aria-hidden />
                ) : (
                  <Mic size={40} aria-hidden />
                )}
              </span>
              <span className="sr-only">{mic.listening ? 'Stop listening' : 'Tap to speak'}</span>
            </button>
            <span className="text-xs font-bold text-slate-600" aria-live="polite">
              {!mic.supported ? 'Mic unavailable' : transcribing ? 'Transcribing…' : mic.listening ? 'Listening… tap to stop' : 'Tap to speak'}
            </span>
            {mic === groqMic && <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Groq Whisper</span>}
          </div>
          <NoiseMeter db={db} noisy={settings.noisy} onToggleNoisy={() => store.updateSettings({ noisy: !settings.noisy })} />
        </div>

        {!mic.supported && (
          <p className="mt-3 flex items-start gap-2 rounded-lg bg-slate-100 p-2 text-xs text-slate-600">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden />
            This browser has no built-in speech recognition. Dictate into the box with Wispr Flow or type your command.
          </p>
        )}
        {mic.error && (
          <p className="mt-3 flex items-start gap-2 rounded-lg bg-danger-soft p-2 text-xs font-medium text-red-900" role="alert">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            {mic.error}
          </p>
        )}

        <div className="mt-3">
          <label htmlFor="transcript" className="label">
            Live transcript · editable · Wispr Flow ready
          </label>
          <textarea
            id="transcript"
            value={mic.interim ? `${transcript} ${mic.interim}`.trim() : transcript}
            onChange={(e) => {
              confidence.current = null;
              setTranscript(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                run();
              }
            }}
            readOnly={mic.listening}
            rows={3}
            placeholder="Bolo ya type karo… e.g. “Ravi Kumar aur Sita absent hain, 10 present, MDM 9”"
            className="mt-1 w-full rounded-lg border-2 border-slate-300 p-3 text-base leading-relaxed focus:border-ink"
          />
        </div>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={run} disabled={busy || transcript.trim() === ''} className="btn-primary min-h-14 flex-1 text-base">
            {busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden /> : <Play size={20} aria-hidden />}
            {busy ? 'Agent working…' : 'Run Agent'}
          </button>
          <button
            type="button"
            onClick={() => {
              confidence.current = null;
              setTranscript('');
            }}
            disabled={transcript === ''}
            className="btn-ghost min-h-14"
          >
            <Eraser size={18} aria-hidden />
            <span className="hidden sm:inline">Clear</span>
            <span className="sr-only sm:hidden">Clear transcript</span>
          </button>
        </div>

        <div className="mt-4">
          <p className="label mb-1.5">Tap to fill an example command</p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {[
              { tag: 'Attendance', text: 'Ravi absent, 11 present, MDM 10' },
              { tag: '+ Add Student', text: 'Add student Rahul roll 15 phone 9876543210' },
              { tag: 'Marks', text: 'UT2 Maths: Ravi 18, Priya 20, Arjun 15' },
              { tag: '- Remove Student', text: 'Remove student Arjun Reddy' },
              { tag: 'Diary', text: 'Period 3: Fractions chapter, 12 present' },
              { tag: 'SMS', text: 'Ravi ke parents ko SMS bhejo' },
            ].map((ex) => (
              <button
                key={ex.tag}
                type="button"
                onClick={() => {
                  confidence.current = null;
                  setTranscript(ex.text);
                }}
                className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-left text-xs text-slate-600 transition-colors hover:border-ink/40 hover:bg-ink-soft/40"
              >
                <span className="block font-bold text-ink">{ex.tag}</span>
                <span className="block truncate">{ex.text}</span>
              </button>
            ))}
          </div>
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

      <div ref={cardRef}>
        {staged && plan ? (
          <DiffCard
            staged={staged}
            plan={plan}
            onFix={store.applyPlanFix}
            onSmsEdit={store.updateSmsEdit}
            onConfirm={store.confirmStaged}
            onDiscard={() => store.discardStaged()}
          />
        ) : (
          <section className="rounded-xl border-2 border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">
            No pending changes. Speak, dictate or tap a chip - every edit is shown here for your approval before the sheet is touched.
          </section>
        )}
      </div>

      <section className="card flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between" aria-label="Undo">
        <div className="min-w-0 text-sm">
          <p className="font-bold text-slate-800">
            Undo stack · {undoStack.length} commit{undoStack.length === 1 ? '' : 's'}
          </p>
          <p className="truncate text-slate-600">
            {lastCommit ? `Last: ${lastCommit.summary} · ${shortTime(lastCommit.at)}` : 'Nothing committed yet.'}
          </p>
        </div>
        <button type="button" onClick={store.undoLast} disabled={!lastCommit} className="btn-danger-outline shrink-0">
          <Undo2 size={18} aria-hidden />
          Undo Last Commit
        </button>
      </section>

      <AgentTrace steps={store.trace} />
    </div>
  );
}
