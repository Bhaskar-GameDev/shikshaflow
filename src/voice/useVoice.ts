import { useCallback, useRef, useState } from 'react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useRecorder } from './useRecorder';
import { transcribeWithGroq } from '../lib/groqTranscribe';
import { concatChunks, encodeWav, resample, toWisprWavBase64 } from './wav';
import { transcribeWithWispr, type WisprPath } from './wisprFlow';

/**
 * One push-to-talk mic for the whole app.
 * - Wispr Flow API when a key is configured (settings or VITE_WISPR_API_KEY).
 * - Else Groq Whisper when a Groq key is configured (settings or VITE_GROQ_API_KEY) and the app is online.
 * - Otherwise "mock mode": the browser's built-in speech recognition, clearly labelled,
 *   so the mic still works in a demo before the Wispr key is approved.
 */

export type VoiceEngine = 'wispr' | 'groq' | 'browser' | 'none';
export type VoicePhase = 'idle' | 'listening' | 'transcribing';

export interface HeardMeta {
  engine: Exclude<VoiceEngine, 'none'>;
  /** Cloud transcription round-trip time, ms. */
  latencyMs: number | null;
  path: WisprPath | null;
  confidence: number | null;
  /** How long the teacher/child spoke, ms (recording length, or tap-to-result for browser speech). */
  audioMs: number | null;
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
  const v = (import.meta.env as Record<string, string | undefined>).VITE_WISPR_API_KEY;
  return typeof v === 'string' ? v.trim() : '';
}

export function useVoice(opts: {
  wisprKey: string;
  /** Effective Groq key (settings or env); empty disables Groq transcription. */
  groqKey?: string;
  /** Groq needs the network; when offline the browser recognizer is used instead. */
  online?: boolean;
  micLang: string;
  onText: (text: string, meta: HeardMeta) => void;
}): VoiceState {
  const key = opts.wisprKey.trim() || envWisprKey();
  const groqKey = (opts.groqKey ?? '').trim();
  const [transcribing, setTranscribing] = useState(false);
  const [wisprError, setWisprError] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<HeardMeta | null>(null);
  const startedAt = useRef(0);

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
    if (engineRef.current === 'groq') {
      const wav = encodeWav(resample(concatChunks(rec.chunks), rec.sampleRate));
      const sentAt = performance.now();
      transcribeWithGroq({ audio: new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }), apiKey: groqKey, lang: opts.micLang })
        .then((r) => {
          if (!r.text) throw new Error('No speech heard. Tap the mic and try again.');
          emit(r.text, { engine: 'groq', latencyMs: performance.now() - sentAt, path: null, confidence: r.confidence > 0 ? r.confidence : null, audioMs });
        })
        .catch((err: unknown) => setWisprError(err instanceof Error ? err.message : 'Groq transcription failed'))
        .finally(() => setTranscribing(false));
      return;
    }
    const audio = toWisprWavBase64(rec.chunks, rec.sampleRate);
    transcribeWithWispr(key, audio)
      .then((r) => emit(r.text, { engine: 'wispr', latencyMs: r.latencyMs, path: r.path, confidence: null, audioMs }))
      .catch((err: unknown) => setWisprError(err instanceof Error ? err.message : 'Wispr Flow failed'))
      .finally(() => setTranscribing(false));
  });

  const browser = useSpeechRecognition(opts.micLang, (text, conf) => {
    emit(text, { engine: 'browser', latencyMs: null, path: null, confidence: conf > 0 ? conf : null, audioMs: performance.now() - startedAt.current });
  });

  const engine: VoiceEngine = key ? 'wispr' : groqKey && opts.online !== false ? 'groq' : browser.supported ? 'browser' : 'none';
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const recorded = engine === 'wispr' || engine === 'groq';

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
    error: recorded ? (recorder.error ?? wisprError) : browser.error,
    lastMeta,
    toggle,
  };
}
