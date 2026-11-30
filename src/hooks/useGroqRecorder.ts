import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribeWithGroq } from '../lib/groqTranscribe';
import type { SpeechRecognitionState } from './useSpeechRecognition';

/** Hard stop so a forgotten mic never uploads minutes of audio. */
const MAX_RECORDING_MS = 30000;
/** Recordings shorter than this are treated as accidental taps. */
const MIN_RECORDING_MS = 400;

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
}

/**
 * Records one utterance with MediaRecorder and transcribes it with Groq Whisper.
 * Exposes the same shape as useSpeechRecognition so the UI can swap between them.
 */
export function useGroqRecorder(
  apiKey: string,
  lang: string,
  onFinal: (text: string, confidence: number) => void,
): SpeechRecognitionState & { transcribing: boolean } {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  const supported =
    typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

  const stop = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
  }, []);

  const start = useCallback(async () => {
    if (!supported || transcribing) return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      setError(
        name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow the mic, or type / dictate with Wispr Flow.'
          : name === 'NotFoundError'
            ? 'No microphone was found on this device.'
            : 'Could not start the microphone. Try again.',
      );
      return;
    }
    const mimeType = pickMimeType();
    const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const startedAt = Date.now();
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
      setListening(false);
      if (Date.now() - startedAt < MIN_RECORDING_MS || chunks.length === 0) {
        setError('No speech heard. Tap the mic, speak, then tap again to stop.');
        return;
      }
      setTranscribing(true);
      try {
        const audio = new Blob(chunks, { type: rec.mimeType || mimeType || 'audio/webm' });
        const { text, confidence } = await transcribeWithGroq({ audio, apiKey, lang });
        if (text) onFinalRef.current(text, confidence);
        else setError('No speech heard. Tap the mic and try again.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Groq transcription failed.');
      } finally {
        setTranscribing(false);
      }
    };
    recRef.current = rec;
    rec.start();
    setListening(true);
    timerRef.current = setTimeout(stop, MAX_RECORDING_MS);
  }, [apiKey, lang, stop, supported, transcribing]);

  const toggle = useCallback(() => {
    if (recRef.current) stop();
    else void start();
  }, [start, stop]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      const rec = recRef.current;
      if (rec) {
        rec.onstop = null;
        if (rec.state !== 'inactive') rec.stop();
        rec.stream.getTracks().forEach((t) => t.stop());
      }
    },
    [],
  );

  return { supported, listening, transcribing, interim: '', error, toggle, stop };
}
