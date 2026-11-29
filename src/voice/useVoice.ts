import { useCallback, useRef, useState } from 'react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useRecorder } from './useRecorder';
import { toWisprWavBase64 } from './wav';
import { transcribeWithWispr, type WisprPath } from './wisprFlow';

/**
 * One push-to-talk mic for the whole app.
 * - Wispr Flow API when a key is configured (settings or VITE_WISPR_API_KEY).
 * - Otherwise "mock mode": the browser's built-in speech recognition, clearly labelled,
 *   so the mic still works in a demo before the Wispr key is approved.
 */

export type VoiceEngine = 'wispr' | 'browser' | 'none';
export type VoicePhase = 'idle' | 'listening' | 'transcribing';

export interface HeardMeta {
  engine: Exclude<VoiceEngine, 'none'>;
  /** Wispr round-trip time, ms. */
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

export function useVoice(opts: { wisprKey: string; micLang: string; onText: (text: string, meta: HeardMeta) => void }): VoiceState {
  const key = opts.wisprKey.trim() || envWisprKey();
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
    const audio = toWisprWavBase64(rec.chunks, rec.sampleRate);
    const audioMs = (rec.chunks.reduce((n, c) => n + c.length, 0) / rec.sampleRate) * 1000;
    transcribeWithWispr(key, audio)
      .then((r) => emit(r.text, { engine: 'wispr', latencyMs: r.latencyMs, path: r.path, confidence: null, audioMs }))
      .catch((err: unknown) => setWisprError(err instanceof Error ? err.message : 'Wispr Flow failed'))
      .finally(() => setTranscribing(false));
  });

  const browser = useSpeechRecognition(opts.micLang, (text, conf) => {
    emit(text, { engine: 'browser', latencyMs: null, path: null, confidence: conf > 0 ? conf : null, audioMs: performance.now() - startedAt.current });
  });

  const engine: VoiceEngine = key ? 'wispr' : browser.supported ? 'browser' : 'none';

  const toggle = useCallback(() => {
    setWisprError(null);
    if (!recorder.recording && !browser.listening) startedAt.current = performance.now();
    if (engine === 'wispr') {
      if (recorder.recording) recorder.stop();
      else if (!transcribing) void recorder.start();
    } else if (engine === 'browser') {
      browser.toggle();
    }
  }, [engine, recorder, transcribing, browser]);

  const phase: VoicePhase = transcribing ? 'transcribing' : recorder.recording || browser.listening ? 'listening' : 'idle';

  return {
    engine,
    phase,
    level: engine === 'wispr' ? recorder.level : browser.listening ? 0.5 : 0,
    interim: engine === 'browser' ? browser.interim : '',
    error: engine === 'wispr' ? (recorder.error ?? wisprError) : browser.error,
    lastMeta,
    toggle,
  };
}
