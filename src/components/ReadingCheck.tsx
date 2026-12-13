import { useEffect, useMemo, useState } from 'react';
import { BookOpen, LoaderCircle, Mic, Play, RotateCcw, Square, UserRound } from 'lucide-react';
import { encouragement } from '../lib/phrases';
import { PASSAGES, demoReadingOf, liveStatuses, passageWords, scoreReading, type ReadingCheck as Check, type WordStatus } from '../lib/reading';
import { uid } from '../lib/dates';
import type { ShikshaStore } from '../store/useShikshaStore';
import { useVoice } from '../voice/useVoice';
import { effectiveSarvamKey } from '../types';
import { rosterOf } from '../lib/studentHistory';

const WORD_TONE: Record<WordStatus | 'pending', string> = {
  correct: 'bg-confirm-soft text-confirm-dark',
  close: 'bg-warn-soft text-amber-900',
  missed: 'bg-danger-soft text-red-800 line-through decoration-2',
  pending: 'text-slate-900',
};

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export interface ReadingPreset {
  student: string;
  level: 1 | 2 | 3;
}

/** Early-grade oral reading check: pick a child, they read aloud, words light up, fluency is saved to their profile. */
export function ReadingCheck({ store, preset, onOpenProfile }: { store: ShikshaStore; preset: ReadingPreset | null; onOpenProfile: (name: string) => void }) {
  const names = useMemo(
    () => rosterOf(store.workbook).map((s) => s.name),
    [store.workbook],
  );
  const [student, setStudent] = useState(preset?.student ?? names[0] ?? '');
  const [level, setLevel] = useState<1 | 2 | 3>(preset?.level ?? 2);
  const [passageIndex, setPassageIndex] = useState(0);
  const [live, setLive] = useState('');
  const [result, setResult] = useState<Check | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);

  useEffect(() => {
    if (preset) {
      setStudent(preset.student);
      setLevel(preset.level);
      setResult(null);
      setLive('');
    }
  }, [preset]);
  useEffect(() => {
    if (student && !names.includes(student)) setStudent('');
  }, [names, student]);

  const pool = PASSAGES.filter((p) => p.level === level);
  const passage = pool[passageIndex % pool.length];

  const [demoResult, setDemoResult] = useState(false);
  const finish = (heard: string, durationMs: number, demo = false): void => {
    const scored = scoreReading(passage.text, heard, durationMs);
    const check: Check = { ...scored, id: uid('read'), student, passageId: passage.id, level, at: new Date().toISOString() };
    setResult(check);
    setDemoResult(demo);
    setLive('');
    // A demo run is a made-up reading: it is shown, never saved to the child's record (SF-27).
    if (!demo) store.addReadingCheck(check);
    store.say(encouragement(student, scored.accuracy, store.getTeacherLang() === 'en' ? 'hi' : store.getTeacherLang()));
  };

  // Long-form mode so a slow reader is not cut off after a pause or 25 seconds. No keyterms: hinting
  // the passage's words would make the child's reading sound more accurate than it was.
  const voice = useVoice({
    sarvamKey: effectiveSarvamKey(),
    online: store.online,
    micLang: 'en-IN',
    longForm: true,
    onText: (text, meta) => finish(text, meta.audioMs ?? 20000),
  });
  useEffect(() => {
    if (voice.interim) setLive(voice.interim);
  }, [voice.interim]);

  const start = (): void => {
    if (voice.phase === 'idle') {
      setResult(null);
      setLive('');
    }
    voice.toggle();
  };

  /** A child reading at ~58 words per minute with one skipped and one mispronounced word. */
  const playDemo = async (): Promise<void> => {
    setDemoRunning(true);
    setResult(null);
    const heard = demoReadingOf(passage.text).split(' ');
    const perWord = 60000 / 58;
    for (let i = 1; i <= heard.length; i++) {
      setLive(heard.slice(0, i).join(' '));
      await wait(Math.min(perWord, 4500 / heard.length));
    }
    await wait(300);
    setDemoRunning(false);
    finish(heard.join(' '), heard.length * perWord, true);
  };

  const statuses: (WordStatus | 'pending')[] = result ? result.statuses : live ? liveStatuses(passage.text, live) : [];
  const words = passageWords(passage.text);
  const counts = result
    ? { correct: result.statuses.filter((s) => s === 'correct').length, close: result.statuses.filter((s) => s === 'close').length, missed: result.statuses.filter((s) => s === 'missed').length }
    : null;
  const busy = voice.phase !== 'idle' || demoRunning;

  return (
    <div className="space-y-3">
      <section className="card p-4" aria-label="Choose student">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1">
            <span className="label">Student</span>
            <select
              value={student}
              onChange={(e) => {
                setStudent(e.target.value);
                setResult(null);
              }}
              disabled={busy}
              className="mt-1 h-11 w-full rounded-lg border-2 border-slate-300 bg-white px-2 text-base font-semibold focus:border-ink"
            >
              <option value="">Choose a student</option>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <div role="group" aria-label="Reading level">
            <span className="label" aria-hidden>Level</span>
            <div className="mt-1 flex gap-1">
              {([1, 2, 3] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setLevel(l);
                    setPassageIndex(0);
                    setResult(null);
                  }}
                  aria-pressed={level === l}
                  aria-label={`Level ${l}`}
                  className={`h-11 w-11 rounded-lg border-2 text-base font-bold ${level === l ? 'border-ink bg-ink text-white' : 'border-slate-300 bg-white text-slate-700'}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="card p-5" aria-label="Passage">
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <BookOpen size={16} aria-hidden />
            {passage.title}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setPassageIndex((i) => i + 1);
              setResult(null);
              setLive('');
            }}
            className="-my-2 inline-flex min-h-11 items-center text-xs font-bold text-ink hover:underline disabled:opacity-50"
          >
            Another passage
          </button>
        </div>
        <p className="text-2xl font-semibold leading-[2.6rem] sm:text-3xl sm:leading-[3rem]" lang="en">
          {words.map((w, i) => (
            <span key={i} className={`rounded-md px-1 transition-colors ${WORD_TONE[statuses[i] ?? 'pending']}`}>
              {w}{' '}
            </span>
          ))}
        </p>

        <div className="mt-5 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={start}
            disabled={voice.engine === 'none' || voice.phase === 'transcribing' || voice.phase === 'requesting' || demoRunning || !student}
            className={`relative flex h-24 w-24 items-center justify-center rounded-full text-white shadow-lg disabled:cursor-not-allowed disabled:opacity-60 ${
              voice.phase === 'listening' || demoRunning ? 'bg-danger' : 'bg-confirm hover:bg-confirm-dark'
            }`}
          >
            {(voice.phase === 'listening' || demoRunning) && <span className="absolute inset-0 animate-micRing rounded-full bg-danger" aria-hidden />}
            <span className="relative">
              {voice.phase === 'transcribing' ? <LoaderCircle size={36} className="animate-spin" aria-hidden /> : voice.phase === 'listening' ? <Square size={32} aria-hidden /> : <Mic size={40} aria-hidden />}
            </span>
            <span className="sr-only">{voice.phase === 'listening' ? 'Stop' : 'Start reading'}</span>
          </button>
          <p className="text-sm font-bold text-slate-700" aria-live="polite">
            {demoRunning
              ? `${student.split(' ')[0]} is reading… (demo)`
              : voice.phase === 'listening'
                ? `${student.split(' ')[0]} is reading… tap the square when done (pauses are fine)`
                : voice.phase === 'transcribing'
                  ? 'Checking the reading…'
                  : `Hand the phone to ${student.split(' ')[0] || 'the student'} and tap`}
          </p>
          {voice.error && <p className="text-xs font-medium text-red-800" role="alert">{voice.error}</p>}
          {!busy && !result && (
            <button type="button" disabled={!student} onClick={() => void playDemo()} className="btn-ghost px-3 text-xs">
              <Play size={14} aria-hidden />
              Demo: student reads (not saved)
            </button>
          )}
        </div>
      </section>

      {result && counts && (
        <section className="card animate-slideUp overflow-hidden border-2 border-confirm" aria-label="Fluency result">
          <header className="bg-confirm px-4 py-2.5 text-white">
            <h3 className="text-base font-bold">Fluency · {student}</h3>
          </header>
          <div className="space-y-3 p-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-ink-soft px-3 py-3 text-center text-ink">
                <p className="text-3xl font-extrabold tabular-nums">{result.wpm}</p>
                <p className="text-xs font-bold uppercase tracking-wide">words / min</p>
              </div>
              <div className="rounded-xl bg-confirm-soft px-3 py-3 text-center text-confirm-dark">
                <p className="text-3xl font-extrabold tabular-nums">{Math.round(result.accuracy * 100)}%</p>
                <p className="text-xs font-bold uppercase tracking-wide">accuracy</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-bold">
              <span className="rounded-full bg-confirm-soft px-2.5 py-1 text-confirm-dark">{counts.correct} clear</span>
              <span className="rounded-full bg-warn-soft px-2.5 py-1 text-amber-900">{counts.close} hesitated / close</span>
              <span className="rounded-full bg-danger-soft px-2.5 py-1 text-red-800">{counts.missed} skipped / misread</span>
            </div>
            <p className={demoResult ? 'text-sm font-semibold text-warn-dark' : 'text-sm text-slate-600'}>
              {demoResult ? `Demo only: not saved to ${student}'s profile.` : `Saved to ${student}'s profile.`}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-ghost min-h-11 flex-1"
                onClick={() => {
                  setResult(null);
                  setLive('');
                }}
              >
                <RotateCcw size={16} aria-hidden />
                Read again
              </button>
              <button type="button" className="btn-primary min-h-11 flex-1" onClick={() => onOpenProfile(student)}>
                <UserRound size={16} aria-hidden />
                Open profile
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
