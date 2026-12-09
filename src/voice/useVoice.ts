import { useCallback, useRef } from 'react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';

/**
 * One push-to-talk mic for the whole app, using the browser's built-in speech recognition.
 * No audio is recorded or sent to an outside speech service by the app itself.
 */

export type VoiceEngine = 'browser' | 'none';
export type VoicePhase = 'idle' | 'listening';

export interface HeardMeta {
  engine: 'browser';
  confidence: number | null;
  /** How long the teacher/child spoke, ms (tap-to-result). */
  audioMs: number | null;
}

export interface VoiceState {
  engine: VoiceEngine;
  phase: VoicePhase;
  level: number;
  interim: string;
  error: string | null;
  toggle: () => void;
}

export function useVoice(opts: {
  micLang: string;
  onText: (text: string, meta: HeardMeta) => void;
  /** Reading check: keep listening through pauses. */
  longForm?: boolean;
}): VoiceState {
  const startedAt = useRef(0);

  const browser = useSpeechRecognition(
    opts.micLang,
    (text, conf) => {
      opts.onText(text, { engine: 'browser', confidence: conf > 0 ? conf : null, audioMs: performance.now() - startedAt.current });
    },
    opts.longForm,
  );

  const engine: VoiceEngine = browser.supported ? 'browser' : 'none';

  const toggle = useCallback(() => {
    if (!browser.listening) startedAt.current = performance.now();
    if (engine === 'browser' || browser.listening) browser.toggle();
  }, [engine, browser]);

  return {
    engine,
    phase: browser.listening ? 'listening' : 'idle',
    level: browser.listening ? 0.5 : 0,
    interim: browser.interim,
    error: browser.error,
    toggle,
  };
}
