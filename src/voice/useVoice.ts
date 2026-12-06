import { useCallback, useRef, useState } from 'react';
import { envKey } from '../types';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useRecorder } from './useRecorder';
import { transcribeWithGroq } from '../lib/groqTranscribe';
import { transcribeWithSarvam } from '../lib/sarvamTranscribe';
import { concatChunks, encodeWav, resample, toWisprWavBase64 } from './wav';
import { transcribeWithWispr, type WisprPath } from './wisprFlow';

/**
 * One push-to-talk mic for the whole app.
 * - Wispr Flow API when a key is configured (settings or VITE_WISPR_API_KEY).
 * - Else Sarvam AI (Roman-script output for Hindi / Telugu / Hinglish) when a Sarvam key is set and online;
 *   if a Sarvam call fails, the same recording is retried on Groq Whisper when a Groq key is set.
 * - Else Groq Whisper when a Groq key is configured (settings or VITE_GROQ_API_KEY) and the app is online.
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
}

export interface VoiceState {
  engine: VoiceEngine;
  phase: VoicePhase;
  level: number;
  interim: string;
  error: string | null;
  lastMeta: HeardMeta | null;
  toggle: () => void;
}

export function envWisprKey(): string {
  return envKey((import.meta.env as Record<string, string | undefined>).VITE_WISPR_API_KEY);
}

export function useVoice(opts: {
  wisprKey: string;
  /** Effective Sarvam key (settings or env); empty disables Sarvam transcription. */
  sarvamKey?: string;
  /** Effective Groq key (settings or env); empty disables Groq transcription. */
  groqKey?: string;
  /** Groq needs the network; when offline the browser recognizer is used instead. */
  online?: boolean;
  micLang: string;
  onText: (text: string, meta: HeardMeta) => void;
}): VoiceState {
  const key = opts.wisprKey.trim() || envWisprKey();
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
  const isHardFailure = (msg: string): boolean => /rejected|401|403|Could not reach|unreachable|socket|connect/i.test(msg);

  const emit = (text: string, meta: HeardMeta): void => {
    setLastMeta(meta);
    opts.onText(text, meta);
  };

  const recorder = useRecorder((rec) => {
    if (!rec.heardSpeech) {
      setWisprError('No speech heard. Tap the mic and speak.');
      return;
    }
    setTranscribing(true);
    const audioMs = (rec.chunks.reduce((n, c) => n + c.length, 0) / rec.sampleRate) * 1000;
    if (engineRef.current === 'sarvam' || engineRef.current === 'groq') {
      const wav = encodeWav(resample(concatChunks(rec.chunks), rec.sampleRate));
      const audio = new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
      const viaGroq = async (fallbackFrom: string | null): Promise<void> => {
        const sentAt = performance.now();
        const r = await transcribeWithGroq({ audio, apiKey: groqKey, lang: opts.micLang });
        if (!r.text) throw new Error('No speech heard. Tap the mic and try again.');
        emit(r.text, { engine: 'groq', latencyMs: performance.now() - sentAt, path: null, confidence: r.confidence > 0 ? r.confidence : null, audioMs, fallbackFrom });
      };
      const dead: string[] = [];
      const run = async (): Promise<void> => {
        if (engineRef.current !== 'sarvam') {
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
          emit(r.text, { engine: 'sarvam', latencyMs: performance.now() - sentAt, path: null, confidence: null, audioMs });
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
          if (dead.length > 0) {
            setFailed((f) => ({ ...f, ...Object.fromEntries(dead.map((d) => [d, true as const])) }));
            setWisprError(`${msg} Switched to the next voice option - tap the mic again.`);
          } else setWisprError(msg);
        })
        .finally(() => setTranscribing(false));
      return;
    }
    const audio = toWisprWavBase64(rec.chunks, rec.sampleRate);
    transcribeWithWispr(key, audio)
      .then((r) => emit(r.text, { engine: 'wispr', latencyMs: r.latencyMs, path: r.path, confidence: null, audioMs }))
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Wispr Flow failed';
        if (isHardFailure(msg)) {
          setFailed((f) => ({ ...f, [failKey('wispr', key)]: true }));
          setWisprError(`${msg} Switched to the next voice option - tap the mic again.`);
        } else setWisprError(msg);
      })
      .finally(() => setTranscribing(false));
  });

  const browser = useSpeechRecognition(opts.micLang, (text, conf) => {
    emit(text, { engine: 'browser', latencyMs: null, path: null, confidence: conf > 0 ? conf : null, audioMs: performance.now() - startedAt.current });
  });

  const cloud = opts.online !== false;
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
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const recorded = engine === 'wispr' || engine === 'sarvam' || engine === 'groq';

  const toggle = useCallback(() => {
    setWisprError(null);
    if (!recorder.recording && !browser.listening) startedAt.current = performance.now();
    if (recorded) {
      if (recorder.recording) recorder.stop();
      else if (!transcribing) void recorder.start();
    } else if (engine === 'browser') {
      browser.toggle();
    }
  }, [engine, recorded, recorder, transcribing, browser]);

  const phase: VoicePhase = transcribing ? 'transcribing' : recorder.recording || browser.listening ? 'listening' : 'idle';

  return {
    engine,
    phase,
    level: recorded ? recorder.level : browser.listening ? 0.5 : 0,
    interim: engine === 'browser' ? browser.interim : '',
    // After a fallback to the phone's speech, keep showing why (until the next tap clears it).
    error: recorded ? (recorder.error ?? wisprError) : (browser.error ?? wisprError),
    lastMeta,
    toggle,
  };
}
