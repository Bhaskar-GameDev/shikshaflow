import { useCallback, useEffect, useRef, useState } from 'react';
import { rms } from './wav';
import { measureSignal, type SignalLevel } from './signal';

/** Above this RMS level a chunk counts as speech. */
export const SPEECH_RMS = 0.02;
/** Stop this long after the teacher stops talking (Sarvam's own end-of-speech default is 1 s). */
const SILENCE_STOP_MS = 1000;
/** Give up if nobody speaks within this time. */
const NO_SPEECH_MS = 7000;
const MAX_MS = 25000;
/**
 * Long-form mode (reading check, SF-27): a slow reader pauses between words and a level-3 passage
 * takes over a minute at 30 words per minute, so the short command limits cut children off.
 */
const LONG = { silenceStopMs: 5000, noSpeechMs: 12000, maxMs: 150000 };
const SHORT = { silenceStopMs: SILENCE_STOP_MS, noSpeechMs: NO_SPEECH_MS, maxMs: MAX_MS };

export interface Recording {
  chunks: Float32Array[];
  sampleRate: number;
  heardSpeech: boolean;
  /** How far the voice rose above the background in this recording (null when too short). */
  signal: SignalLevel | null;
}

export interface RecorderState {
  recording: boolean;
  /** Live input level 0..1, for the mic animation. */
  level: number;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
}

/**
 * Push-to-talk recorder: raw mono PCM from the mic via Web Audio, stopped by
 * the teacher or automatically after a pause. Calls `onDone` with the audio.
 */
export function useRecorder(onDone: (rec: Recording) => void, longForm = false): RecorderState {
  const limits = longForm ? LONG : SHORT;
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const session = useRef<{ stop: () => void } | null>(null);

  const stop = useCallback(() => session.current?.stop(), []);

  const start = useCallback(async () => {
    if (session.current) return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setError(denied ? 'Microphone permission was denied. Allow the mic or use a demo button.' : 'No microphone was found.');
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const source = ctx.createMediaStreamSource(stream);
    // ScriptProcessor is deprecated but universal and needs no separate worklet file.
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    const startedAt = performance.now();
    let lastSpeech = 0;
    let heardSpeech = false;
    let done = false;

    const finish = (): void => {
      if (done) return;
      done = true;
      node.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      session.current = null;
      setRecording(false);
      setLevel(0);
      onDoneRef.current({ chunks, sampleRate: ctx.sampleRate, heardSpeech, signal: measureSignal(chunks, ctx.sampleRate) });
    };

    node.onaudioprocess = (e) => {
      const chunk = new Float32Array(e.inputBuffer.getChannelData(0));
      chunks.push(chunk);
      const now = performance.now();
      const r = rms(chunk);
      setLevel(Math.min(1, r * 8));
      if (r > SPEECH_RMS) {
        heardSpeech = true;
        lastSpeech = now;
      }
      const elapsed = now - startedAt;
      if ((heardSpeech && now - lastSpeech > limits.silenceStopMs) || (!heardSpeech && elapsed > limits.noSpeechMs) || elapsed > limits.maxMs) {
        finish();
      }
    };
    source.connect(node);
    node.connect(ctx.destination);
    session.current = { stop: finish };
    setRecording(true);
  }, [limits]);

  useEffect(() => () => session.current?.stop(), []);

  return { recording, level, error, start, stop };
}
