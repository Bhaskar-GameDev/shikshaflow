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
  requesting: boolean;
  /** Live input level 0..1, for the mic animation. */
  level: number;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  cancel: () => void;
}

/**
 * Push-to-talk recorder: raw mono PCM from the mic via Web Audio, stopped by
 * the teacher or automatically after a pause. Calls `onDone` with the audio.
 */
export function useRecorder(onDone: (rec: Recording) => void, longForm = false): RecorderState {
  const limits = longForm ? LONG : SHORT;
  const [recording, setRecording] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const session = useRef<{ stop: (discard?: boolean) => void } | null>(null);
  const permissionRequest = useRef<symbol | null>(null);

  const stop = useCallback(() => session.current?.stop(), []);

  const start = useCallback(async () => {
    if (session.current || permissionRequest.current) return;
    const request = Symbol();
    permissionRequest.current = request;
    setRequesting(true);
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      if (permissionRequest.current !== request) return;
      permissionRequest.current = null;
      setRequesting(false);
      const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setError(denied ? 'Microphone permission was denied. Allow the mic or use a demo button.' : 'No microphone was found.');
      return;
    }
    if (permissionRequest.current !== request) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    permissionRequest.current = null;
    setRequesting(false);
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let context: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode;
    let node: ScriptProcessorNode;
    try {
      context = new Ctx();
      source = context.createMediaStreamSource(stream);
      node = context.createScriptProcessor(4096, 1, 1);
      source.connect(node);
      node.connect(context.destination);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      void context?.close().catch(() => {});
      setError('This browser could not record audio. Type your update or use keyboard dictation.');
      return;
    }
    const ctx = context;
    const chunks: Float32Array[] = [];
    const startedAt = performance.now();
    let lastSpeech = 0;
    let heardSpeech = false;
    let done = false;

    const finish = (discard = false): void => {
      if (done) return;
      done = true;
      node.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
      session.current = null;
      setRecording(false);
      setLevel(0);
      if (!discard) onDoneRef.current({ chunks, sampleRate: ctx.sampleRate, heardSpeech, signal: measureSignal(chunks, ctx.sampleRate) });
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
    session.current = { stop: finish };
    setRecording(true);
  }, [limits]);

  const cancel = useCallback(() => {
    permissionRequest.current = null;
    setRequesting(false);
    setError(null);
    session.current?.stop(true);
  }, []);
  useEffect(() => cancel, [cancel]);

  return { recording, requesting, level, error, start, stop, cancel };
}
