import { useCallback, useRef, useState } from 'react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useRecorder } from './useRecorder';
import { transcribeWithGroq } from '../lib/groqTranscribe';
import { transcribeWithSarvam } from '../lib/sarvamTranscribe';
import { concatChunks, encodeWav, resample, toWisprWavBase64 } from './wav';
import { transcribeWithWispr, type WisprPath } from './wisprFlow';
import type { SignalLevel } from './signal';

/**
 * One push-to-talk mic for the whole app.
 * - Wispr Flow API when a key is configured in Settings.
 * - Else Sarvam AI (Roman-script output for Hindi / Telugu / Hinglish) when a Sarvam key is set and online;
 *   if a Sarvam call fails, the same recording is retried on Groq Whisper when a Groq key is set.
 * - Else Groq Whisper when a Groq key is available (Settings, or the school server's) and the app is online.
 * - Otherwise "mock mode": the browser's built-in speech recognition, clearly labelled,
 *   so the mic still works in a demo before the Wispr key is approved.
 */

export type VoiceEngine = 'wispr' | 'sarvam' | 'groq' | 'browser' | 'none';
export type VoicePhase = 'idle' | 'listening' | 'transcribing';

export interface HeardMeta {
  engine: Exclude<VoiceEngine, 'none'>;
  /** Cloud transcription round-trip time, ms. */
  latencyMs: number | null;
  path: WisprPath | null;
  confidence: number | null;
  /** How long the teacher/child spoke, ms (recording length, or tap-to-result for browser speech). */
  audioMs: number | null;
  /** Set when this engine stepped in because another one failed (the reason). */
  fallbackFrom?: string | null;
  /** Voice level above the background, measured from the recording (null for the browser recogniser). */
  signal?: SignalLevel | null;
}

export interface VoiceState {
  engine: VoiceEngine;
  phase: VoicePhase;
  level: number;
  interim: string;
  error: string | null;
  /** Which part failed: the phone's microphone, or the step that turns the recording into text. */
  errorSource: 'mic' | 'speech' | null;
  lastMeta: HeardMeta | null;
  toggle: () => void;
}

export function useVoice(opts: {
  wisprKey: string;
  /** Effective Sarvam key (Settings, or SERVER_KEY for the school server's); empty disables Sarvam. */
  sarvamKey?: string;
  /** Effective Groq key (Settings, or SERVER_KEY for the school server's); empty disables Groq. */
  groqKey?: string;
  /** Groq needs the network; when offline the browser recognizer is used instead. */
  online?: boolean;
  micLang: string;
  onText: (text: string, meta: HeardMeta) => void;
  /** Reading check: record through pauses, up to 2.5 minutes. */
  longForm?: boolean;
}): VoiceState {
  const key = opts.wisprKey.trim();
  const groqKey = (opts.groqKey ?? '').trim();
  const sarvamKey = (opts.sarvamKey ?? '').trim();
  const [transcribing, setTranscribing] = useState(false);
  const [wisprError, setWisprError] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<HeardMeta | null>(null);
  const startedAt = useRef(0);
  /**
   * Cloud engines that failed with a rejected key or no connection, keyed by engine + key, so a
   * new key is tried again. A failed engine is skipped and the mic falls back to the next one
   * (in the end the phone's own speech), instead of failing on every tap.
   */
  const [failed, setFailed] = useState<Record<string, true>>({});
  const failKey = (engine: string, k: string): string => `${engine}:${k}`;
  // Any 4xx is the service refusing this key or this request shape: retrying the same call on
  // every tap only wastes the teacher's time (and a paid call), so the engine is set aside.
  const isHardFailure = (msg: string): boolean => /rejected|\b4\d\d\b|Could not reach|unreachable|socket|connect/i.test(msg);
  /**
   * The engine and keys a recording was started with. The engine on offer can change while the
   * teacher is speaking (the phone goes offline, a key is edited); the recording is finished and
   * sent by the one it began with, never by whatever happens to be current (SF-39).
   */
  const session = useRef<{ engine: 'wispr' | 'sarvam' | 'groq'; key: string; groqKey: string; sarvamKey: string } | null>(null);
  const cloud = opts.online !== false;
  const cloudRef = useRef(cloud);
  cloudRef.current = cloud;

  const emit = (text: string, meta: HeardMeta): void => {
    setLastMeta(meta);
    opts.onText(text, meta);
  };

  const recorder = useRecorder(
    (rec) => {
    if (!rec.heardSpeech) {
      setWisprError('No speech heard. Tap the mic and speak.');
      return;
    }
    const began = session.current;
    session.current = null;
    if (!began) {
      setWisprError('The recording could not be sent. Tap the mic and say it again.');
      return;
    }
    if (!cloudRef.current) {
      // Offline now: no audio leaves the phone, and nothing is sent with a key that no longer applies.
      setWisprError('The phone went offline while you were speaking, so nothing was sent. Tap the mic and say it again.');
      return;
    }
    const { key, groqKey, sarvamKey } = began;
    setTranscribing(true);
    const audioMs = (rec.chunks.reduce((n, c) => n + c.length, 0) / rec.sampleRate) * 1000;
    if (began.engine === 'sarvam' || began.engine === 'groq') {
      const wav = encodeWav(resample(concatChunks(rec.chunks), rec.sampleRate));
      const audio = new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
      const viaGroq = async (fallbackFrom: string | null): Promise<void> => {
        const sentAt = performance.now();
        const r = await transcribeWithGroq({ audio, apiKey: groqKey, lang: opts.micLang });
        if (!r.text) throw new Error('No speech heard. Tap the mic and try again.');
        emit(r.text, { engine: 'groq', latencyMs: performance.now() - sentAt, path: null, confidence: r.confidence > 0 ? r.confidence : null, audioMs, fallbackFrom, signal: rec.signal });
      };
      const dead: string[] = [];
      const run = async (): Promise<void> => {
        if (began.engine !== 'sarvam') {
          try {
            return await viaGroq(null);
          } catch (err) {
            if (isHardFailure(err instanceof Error ? err.message : '')) dead.push(failKey('groq', groqKey));
            throw err;
          }
        }
        const sentAt = performance.now();
        try {
          const r = await transcribeWithSarvam({ audio, apiKey: sarvamKey, micLang: opts.micLang });
          if (!r.text) throw new Error('No speech heard. Tap the mic and try again.');
          emit(r.text, { engine: 'sarvam', latencyMs: performance.now() - sentAt, path: null, confidence: null, audioMs, signal: rec.signal });
        } catch (err) {
          const why = err instanceof Error ? err.message : 'Sarvam failed';
          if (isHardFailure(why)) dead.push(failKey('sarvam', sarvamKey));
          // Same recording, second engine: the teacher doesn't have to repeat themselves.
          if (groqKey && !failed[failKey('groq', groqKey)] && !/No speech heard/.test(why)) {
            try {
              return await viaGroq(why);
            } catch (e2) {
              const why2 = e2 instanceof Error ? e2.message : 'Groq failed';
              if (isHardFailure(why2)) dead.push(failKey('groq', groqKey));
              // Lead with Sarvam's reason: that is the engine the teacher set up.
              throw new Error(`Sarvam: ${why} Backup (Groq): ${why2}`);
            }
          }
          throw err;
        }
      };
      run()
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Transcription failed';
          setWisprError(dead.length > 0 ? `${msg} Switched to the next voice option - tap the mic again.` : msg);
        })
        .finally(() => {
          // Also when the backup engine saved this recording: a rejected Sarvam key used to be
          // tried again (and paid for) on every tap as long as Groq kept succeeding.
          if (dead.length > 0) setFailed((f) => ({ ...f, ...Object.fromEntries(dead.map((d) => [d, true as const])) }));
          setTranscribing(false);
        });
      return;
    }
    const audio = toWisprWavBase64(rec.chunks, rec.sampleRate);
    transcribeWithWispr(key, audio)
      .then((r) => emit(r.text, { engine: 'wispr', latencyMs: r.latencyMs, path: r.path, confidence: null, audioMs, signal: rec.signal }))
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Wispr Flow failed';
        if (isHardFailure(msg)) {
          setFailed((f) => ({ ...f, [failKey('wispr', key)]: true }));
          setWisprError(`${msg} Switched to the next voice option - tap the mic again.`);
        } else setWisprError(msg);
      })
      .finally(() => setTranscribing(false));
    },
    opts.longForm,
  );

  const browser = useSpeechRecognition(
    opts.micLang,
    (text, conf) => {
      emit(text, { engine: 'browser', latencyMs: null, path: null, confidence: conf > 0 ? conf : null, audioMs: performance.now() - startedAt.current });
    },
    opts.longForm,
  );

  const usable = (e: string, k: string): boolean => k !== '' && !failed[failKey(e, k)];
  // Every cloud engine, Wispr included, is skipped while the app is offline: no audio leaves the phone.
  const engine: VoiceEngine = usable('wispr', key) && cloud
    ? 'wispr'
    : usable('sarvam', sarvamKey) && cloud
      ? 'sarvam'
      : usable('groq', groqKey) && cloud
        ? 'groq'
        : browser.supported
          ? 'browser'
          : 'none';
  const recorded = engine === 'wispr' || engine === 'sarvam' || engine === 'groq';

  const toggle = useCallback(() => {
    setWisprError(null);
    // Stopping always works, whatever the engine on offer has become since the recording began.
    if (recorder.recording) {
      recorder.stop();
      return;
    }
    if (browser.listening) {
      browser.toggle();
      return;
    }
    startedAt.current = performance.now();
    if (engine === 'wispr' || engine === 'sarvam' || engine === 'groq') {
      if (transcribing) return;
      session.current = { engine, key, groqKey, sarvamKey };
      void recorder.start();
    } else if (engine === 'browser') {
      browser.toggle();
    }
  }, [engine, key, groqKey, sarvamKey, recorder, transcribing, browser]);

  const phase: VoicePhase = transcribing ? 'transcribing' : recorder.recording || browser.listening ? 'listening' : 'idle';

  return {
    engine,
    phase,
    level: recorded ? recorder.level : browser.listening ? 0.5 : 0,
    interim: engine === 'browser' ? browser.interim : '',
    // After a fallback to the phone's speech, keep showing why (until the next tap clears it).
    error: recorded ? (recorder.error ?? wisprError) : (browser.error ?? wisprError),
    // A recording that was made but came back with no text (key refused, service down, nothing heard)
    // is not a microphone problem, and the teacher should not be told it is.
    errorSource: (recorded ? recorder.error : browser.error) ? 'mic' : wisprError ? 'speech' : null,
    lastMeta,
    toggle,
  };
}
