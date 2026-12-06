import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Thin wrapper over the Web Speech API. Types are declared locally because
 * SpeechRecognition is still vendor-prefixed and missing from many TS DOM libs.
 */

interface SRAlternative {
  transcript: string;
  confidence: number;
}
interface SRResult {
  isFinal: boolean;
  length: number;
  [index: number]: SRAlternative;
}
interface SRResultList {
  length: number;
  [index: number]: SRResult;
}
interface SREvent {
  resultIndex: number;
  results: SRResultList;
}
interface SRErrorEvent {
  error: string;
}
interface SRInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SRConstructor = new () => SRInstance;

function getConstructor(): SRConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SRConstructor; webkitSpeechRecognition?: SRConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERROR_TEXT: Record<string, string> = {
  'not-allowed': 'Microphone permission was denied. Allow the mic, or type / dictate with Wispr Flow.',
  'service-not-allowed': 'Speech recognition is blocked in this browser. Type or dictate with Wispr Flow.',
  'audio-capture': 'No microphone was found on this device.',
  network: 'Browser speech recognition needs internet. Type or dictate with Wispr Flow - the agent itself works offline.',
  'no-speech': 'No speech heard. Tap the mic and try again.',
};

export interface SpeechRecognitionState {
  supported: boolean;
  listening: boolean;
  interim: string;
  error: string | null;
  toggle: () => void;
  stop: () => void;
}

/**
 * @param onFinal called once per finished utterance with its text and confidence (0..1, 0 when unknown)
 * @param continuous long-form mode (reading check): keep listening through pauses and deliver the
 *                   whole reading once, when the teacher taps stop or the browser ends the session
 */
export function useSpeechRecognition(
  lang: string,
  onFinal: (text: string, confidence: number) => void,
  continuous = false,
): SpeechRecognitionState {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SRInstance | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;
  const supported = getConstructor() !== null;

  const stop = useCallback(() => {
    recRef.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Ctor = getConstructor();
    if (!Ctor) return;
    setError(null);
    setInterim('');
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = continuous;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const collected: string[] = [];
    rec.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const alt = result[0];
        if (!alt) continue;
        if (result.isFinal) {
          if (continuous) collected.push(alt.transcript.trim());
          else onFinalRef.current(alt.transcript.trim(), alt.confidence || 0);
        } else live += alt.transcript;
      }
      setInterim(continuous ? [...collected, live].join(' ').trim() : live);
    };
    rec.onerror = (e) => {
      if (e.error !== 'aborted') setError(ERROR_TEXT[e.error] ?? `Speech recognition error: ${e.error}`);
    };
    rec.onend = () => {
      if (continuous && collected.length > 0) onFinalRef.current(collected.join(' '), 0);
      setListening(false);
      setInterim('');
      recRef.current = null;
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setError('Could not start the microphone. Try again.');
      recRef.current = null;
    }
  }, [lang, continuous]);

  const toggle = useCallback(() => {
    if (recRef.current) stop();
    else start();
  }, [start, stop]);

  useEffect(
    () => () => {
      recRef.current?.abort();
    },
    [],
  );

  return { supported, listening, interim, error, toggle, stop };
}
