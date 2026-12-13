import { useCallback, useEffect, useRef, useState } from 'react';
import { stopSpeaking } from '../lib/speech';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { SPEECH_RMS, useRecorder } from './useRecorder';
import { SARVAM, transcribeWithSarvam } from '../lib/sarvamTranscribe';
import { concatChunks, encodeWav, resample, splitSamples, trimSilence } from './wav';
import type { SignalLevel } from './signal';

/**
 * One push-to-talk mic for the whole app.
 * - Sarvam AI (Roman-script output for Hindi / Telugu / Hinglish, listening for the class's
 *   student names) when a Sarvam key is available (Settings, or the school server's) and online.
 * - Otherwise the browser's built-in speech recognition, so the mic still works with no key.
 */

export const SARVAM_RETRY_MS = 60_000;

export type VoiceEngine = 'sarvam' | 'browser' | 'none';
export type VoicePhase = 'idle' | 'requesting' | 'listening' | 'transcribing';

export interface HeardMeta {
  engine: Exclude<VoiceEngine, 'none'>;
  /** Cloud transcription round-trip time, ms. */
  latencyMs: number | null;
  confidence: number | null;
  /** How long the teacher/child spoke, ms (recording length, or tap-to-result for browser speech). */
  audioMs: number | null;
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
  cancel: () => void;
}

export function useVoice(opts: {
  /** Effective Sarvam key (Settings, or SERVER_KEY for the school server's); empty disables Sarvam. */
  sarvamKey?: string;
  /** The app uses its local command box when online speech is switched off. */
  online?: boolean;
  micLang: string;
  /** Words Sarvam should listen for, e.g. the class's student names. */
  keyterms?: readonly string[];
  onText: (text: string, meta: HeardMeta) => void;
  /** Reading check: record through pauses, up to 2.5 minutes. */
  longForm?: boolean;
}): VoiceState {
  const sarvamKey = (opts.sarvamKey ?? '').trim();
  const [transcribing, setTranscribing] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<HeardMeta | null>(null);
  const startedAt = useRef(0);
  const upload = useRef<AbortController | null>(null);
  useEffect(() => () => upload.current?.abort(), []);
  /**
   * A Sarvam key that was rejected or could not reach Sarvam. It is skipped for SARVAM_RETRY_MS
   * and the mic falls back to the phone's own speech, then retried automatically. A new key is
   * tried immediately.
   */
  const [failed, setFailed] = useState<{ key: string; at: number } | null>(null);
  useEffect(() => {
    if (!failed) return undefined;
    const left = Math.max(0, SARVAM_RETRY_MS - (Date.now() - failed.at));
    const timer = window.setTimeout(() => setFailed((cur) => (cur === failed ? null : cur)), left);
    return () => window.clearTimeout(timer);
  }, [failed]);
  // Any 4xx is the service refusing this key or this request shape.
  const isHardFailure = (msg: string): boolean => /rejected|\b[45]\d\d\b|rate limit|timed out|Could not reach|unreachable/i.test(msg);
  /**
   * The key a recording was started with. The engine on offer can change while the teacher is
   * speaking (the phone goes offline, a key is edited); the recording is sent with the key it
   * began with, never with whatever happens to be current (SF-39).
   */
  const session = useRef<{ key: string } | null>(null);
  const cloud = opts.online !== false;
  const cloudRef = useRef(cloud);
  cloudRef.current = cloud;
  const keytermsRef = useRef(opts.keyterms);
  keytermsRef.current = opts.keyterms;

  const emit = (text: string, meta: HeardMeta): void => {
    setLastMeta(meta);
    opts.onText(text, meta);
  };

  const recorder = useRecorder((rec) => {
    if (!rec.heardSpeech) {
      setSpeechError('No speech heard. Tap the mic and speak.');
      return;
    }
    const began = session.current;
    session.current = null;
    if (!began) {
      setSpeechError('The recording could not be sent. Tap the mic and say it again.');
      return;
    }
    if (!cloudRef.current) {
      // Offline now: no audio leaves the phone.
      setSpeechError('The phone went offline while you were speaking, so nothing was sent. Tap the mic and say it again.');
      return;
    }
    setTranscribing(true);
    const controller = new AbortController();
    upload.current = controller;
    const audioMs = (rec.chunks.reduce((n, c) => n + c.length, 0) / rec.sampleRate) * 1000;
    // Only the speech (plus 0.3 s each side) is sent: the silence before the teacher starts and the
    // pause that ended the recording would add upload and transcription time for nothing.
    const speech = trimSilence(resample(concatChunks(rec.chunks), rec.sampleRate), SPEECH_RMS);
    // Sarvam takes at most 30 s per request: a long reading is sent in pieces, in order.
    const pieces = splitSamples(speech, SARVAM.maxSeconds - 1);
    const run = async (): Promise<void> => {
      const sentAt = performance.now();
      const texts: string[] = [];
      for (const piece of pieces) {
        if (controller.signal.aborted) return;
        if (!cloudRef.current) throw new Error('The phone went offline. Please repeat the update or type it.');
        const wav = encodeWav(piece);
        const audio = new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
        const r = await transcribeWithSarvam({ audio, apiKey: began.key, micLang: opts.micLang, keyterms: keytermsRef.current, signal: controller.signal });
        if (r.text) texts.push(r.text);
      }
      const text = texts.join(' ').trim();
      if (!text) throw new Error('No speech heard. Tap the mic and try again.');
      if (!controller.signal.aborted) emit(text, { engine: 'sarvam', latencyMs: performance.now() - sentAt, confidence: null, audioMs, signal: rec.signal });
    };
    run()
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Sarvam failed';
        if (isHardFailure(msg)) {
          setFailed({ key: began.key, at: Date.now() });
          setSpeechError(browser.supported ? `${msg} Tap the mic again to use this phone’s speech recognition.` : `${msg} Type your update or use keyboard dictation.`);
        } else setSpeechError(msg);
      })
      .finally(() => {
        if (upload.current === controller) upload.current = null;
        if (!controller.signal.aborted) setTranscribing(false);
      });
  }, opts.longForm);

  const browser = useSpeechRecognition(
    opts.micLang,
    (text, conf) => {
      emit(text, { engine: 'browser', latencyMs: null, confidence: conf > 0 ? conf : null, audioMs: performance.now() - startedAt.current });
    },
    opts.longForm,
  );

  // No audio leaves the phone while the app is offline.
  const sarvamBlocked = failed !== null && failed.key === sarvamKey && Date.now() - failed.at < SARVAM_RETRY_MS;
  const engine: VoiceEngine = !cloud ? 'none' : sarvamKey !== '' && !sarvamBlocked ? 'sarvam' : browser.supported ? 'browser' : 'none';
  const recorded = engine === 'sarvam';

  const toggle = useCallback(() => {
    setSpeechError(null);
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
    stopSpeaking();
    if (engine === 'sarvam') {
      if (transcribing) return;
      session.current = { key: sarvamKey };
      void recorder.start();
    } else if (engine === 'browser') {
      browser.toggle();
    }
  }, [engine, sarvamKey, recorder, transcribing, browser]);

  const phase: VoicePhase = transcribing ? 'transcribing' : recorder.requesting ? 'requesting' : recorder.recording || browser.listening ? 'listening' : 'idle';
  const cancel = useCallback(() => {
    setSpeechError(null);
    recorder.cancel();
    browser.cancel();
    upload.current?.abort();
    session.current = null;
    setTranscribing(false);
  }, [recorder.cancel, browser.cancel]);
  useEffect(() => { if (!cloud) cancel(); }, [cloud, cancel]);

  return {
    engine,
    phase,
    level: recorded ? recorder.level : browser.listening ? 0.5 : 0,
    interim: engine === 'browser' ? browser.interim : '',
    // After a fallback to the phone's speech, keep showing why (until the next tap clears it).
    error: recorded ? (recorder.error ?? speechError) : (browser.error ?? speechError),
    // A recording that came back with no text (key refused, service down, nothing heard) is not a
    // microphone problem, and the teacher should not be told it is.
    errorSource: (recorded ? recorder.error : browser.error) ? 'mic' : speechError ? 'speech' : null,
    lastMeta,
    toggle,
    cancel,
  };
}
