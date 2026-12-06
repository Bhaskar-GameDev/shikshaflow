import { aiRoute } from './schoolServer';
/**
 * Speech-to-text through Sarvam AI (Saaras), built for Indian languages and code-mixed speech.
 *
 * `mode: 'translit'` returns Roman script ("Ravi nahi aaya, MDM tees") even when the teacher
 * speaks Hindi or Telugu, which is exactly what the on-device parser reads - so Hindi / Telugu
 * mic settings keep working offline-parser-side, unlike Whisper's Devanagari / Telugu output.
 *
 * Every wire detail lives in SARVAM below; adjust there if Sarvam changes the API.
 */
export const SARVAM = {
  /**
   * Every hosted form of the app (dev server, Docker/nginx, Vercel) forwards /sarvam-api to
   * Sarvam, so the browser never makes a cross-site call. Only the single-file build opened
   * from disk (file://) has no server and calls Sarvam directly.
   */
  url: typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol) ? '/sarvam-api/speech-to-text' : 'https://api.sarvam.ai/speech-to-text',
  keyHeader: 'api-subscription-key',
  model: ((import.meta.env as Record<string, string | undefined>).VITE_SARVAM_MODEL ?? '').trim() || 'saaras:v3',
  mode: 'translit',
  timeoutMs: 20000,
} as const;

export interface SarvamResult {
  text: string;
  /** Language Sarvam detected, e.g. "hi-IN". */
  language: string | null;
}

/** Mic setting -> Sarvam language code. English-India is left to auto-detect because teachers mix languages. */
export function sarvamLanguage(micLang: string): string {
  const iso = micLang.split('-')[0]?.toLowerCase();
  if (iso === 'hi') return 'hi-IN';
  if (iso === 'te') return 'te-IN';
  return 'unknown';
}

export async function transcribeWithSarvam(args: { audio: Blob; apiKey: string; micLang: string }): Promise<SarvamResult> {
  const form = new FormData();
  form.append('file', args.audio, 'speech.wav');
  form.append('model', SARVAM.model);
  form.append('mode', SARVAM.mode);
  form.append('language_code', sarvamLanguage(args.micLang));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SARVAM.timeoutMs);
  try {
    const route = aiRoute('sarvam-stt', args.apiKey, { url: SARVAM.url, headers: { [SARVAM.keyHeader]: args.apiKey } });
    const res = await fetch(route.url, {
      method: 'POST',
      signal: controller.signal,
      headers: route.headers,
      body: form,
    });
    if (!res.ok) {
      let detail = '';
      try {
        const body = (await res.json()) as { error?: { message?: string }; message?: string; detail?: unknown };
        detail = body.error?.message ?? body.message ?? (typeof body.detail === 'string' ? body.detail : '');
      } catch {
        /* no JSON body */
      }
      const reason =
        res.status === 401 || res.status === 403
          ? 'Sarvam rejected the API key'
          : res.status === 429
            ? 'Sarvam rate limit reached'
            : `Sarvam transcription failed (HTTP ${res.status})`;
      throw new Error(detail ? `${reason}: ${detail}` : `${reason}.`);
    }
    const body = (await res.json()) as { transcript?: unknown; language_code?: unknown };
    return {
      text: typeof body.transcript === 'string' ? body.transcript.trim() : '',
      language: typeof body.language_code === 'string' ? body.language_code : null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('Sarvam transcription timed out.');
    // A TypeError here is a network failure or a browser CORS block.
    if (err instanceof TypeError) throw new Error('Could not reach Sarvam (network or browser block).');
    throw err instanceof Error ? err : new Error('Sarvam transcription failed.');
  } finally {
    clearTimeout(timer);
  }
}
