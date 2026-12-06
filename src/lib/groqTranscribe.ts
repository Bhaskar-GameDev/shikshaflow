import { aiRoute } from './schoolServer';
/**
 * Speech-to-text through Groq's hosted Whisper. Used instead of the browser's
 * Web Speech API whenever a Groq key is available, because Whisper handles
 * Hinglish / Tenglish classroom speech far better and works in every browser
 * that can record audio (Firefox, Safari, in-app webviews).
 */

const ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';
const TIMEOUT_MS = 20000;
export const GROQ_STT_MODEL = 'whisper-large-v3-turbo';

/** Vocabulary hint so Whisper spells names and school terms the way the parser expects. */
const PROMPT =
  'Indian school teacher giving a command in Hinglish, Tenglish or English, Roman script. ' +
  'Words: absent, present, MDM, mid-day meal, marks, UT1, UT2, period, diary, SMS, roll number, add student, remove student, nahi aaya, raledu.';

export interface Transcription {
  text: string;
  /** 0..1 estimate derived from Whisper's average log-probability; 0 when unknown. */
  confidence: number;
}

export interface TranscribeArgs {
  audio: Blob;
  apiKey: string;
  /** BCP-47 mic language from Settings, e.g. "en-IN", "hi-IN", "te-IN". */
  lang: string;
}

function fileNameFor(type: string): string {
  if (type.includes('ogg')) return 'speech.ogg';
  if (type.includes('mp4') || type.includes('aac')) return 'speech.m4a';
  if (type.includes('wav')) return 'speech.wav';
  return 'speech.webm';
}

export async function transcribeWithGroq({ audio, apiKey, lang }: TranscribeArgs): Promise<Transcription> {
  const form = new FormData();
  form.append('file', audio, fileNameFor(audio.type));
  form.append('model', GROQ_STT_MODEL);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  const iso = lang.split('-')[0]?.toLowerCase();
  if (iso === 'hi' || iso === 'te' || iso === 'en') form.append('language', iso);
  if (iso !== 'hi' && iso !== 'te') form.append('prompt', PROMPT);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const route = aiRoute('groq-stt', apiKey, { url: ENDPOINT, headers: { Authorization: `Bearer ${apiKey}` } });
    const res = await fetch(route.url, {
      method: 'POST',
      signal: controller.signal,
      headers: route.headers,
      body: form,
    });
    if (!res.ok) {
      throw new Error(
        res.status === 401 ? 'Groq rejected the API key (401).' : res.status === 429 ? 'Groq rate limit reached (429). Try again in a moment.' : `Groq transcription failed (HTTP ${res.status}).`,
      );
    }
    const body = (await res.json()) as { text?: unknown; segments?: { avg_logprob?: number; no_speech_prob?: number }[] };
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const segs = Array.isArray(body.segments) ? body.segments.filter((s) => typeof s.avg_logprob === 'number') : [];
    let confidence = 0;
    if (segs.length > 0) {
      const avg = segs.reduce((sum, s) => sum + (s.avg_logprob as number), 0) / segs.length;
      const noSpeech = segs.reduce((m, s) => Math.max(m, s.no_speech_prob ?? 0), 0);
      confidence = Math.max(0, Math.min(1, Math.exp(avg) * (1 - noSpeech * 0.5)));
    }
    return { text, confidence };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('Groq transcription timed out.');
    if (err instanceof TypeError) throw new Error('Network unreachable - Groq transcription needs internet.');
    throw err instanceof Error ? err : new Error('Groq transcription failed.');
  } finally {
    clearTimeout(timer);
  }
}
