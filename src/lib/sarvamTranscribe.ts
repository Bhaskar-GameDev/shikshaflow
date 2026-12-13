import { aiRoute } from './schoolServer';
/**
 * Speech-to-text through Sarvam AI (Saaras), built for Indian languages and code-mixed speech.
 *
 * `mode: 'translit'` returns Roman script ("Ravi nahi aaya, MDM tees") even when the teacher
 * speaks Hindi or Telugu, which is exactly what the on-device parser reads - so Hindi / Telugu
 * mic settings keep working with the on-device parser.
 *
 * `keyterms` (saaras:v4) are words to listen for: the class's student names, so "Sita Devi"
 * is not heard as "Shweta Devi". Sarvam takes up to 50, each up to 64 characters.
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
  model: ((import.meta.env as Record<string, string | undefined>).VITE_SARVAM_MODEL ?? '').trim() || 'saaras:v4',
  mode: 'translit',
  timeoutMs: 20000,
  maxKeyterms: 50,
  maxKeytermChars: 64,
  /** The synchronous endpoint takes at most 30 seconds of audio per request. */
  maxSeconds: 30,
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

/** Distinct, non-empty terms within Sarvam's limits, in the order given. */
export function cleanKeyterms(terms: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of terms) {
    const t = raw.replace(/\s+/g, ' ').trim();
    if (!t || t.length > SARVAM.maxKeytermChars || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length === SARVAM.maxKeyterms) break;
  }
  return out;
}

export async function transcribeWithSarvam(args: { audio: Blob; apiKey: string; micLang: string; keyterms?: readonly string[]; signal?: AbortSignal }): Promise<SarvamResult> {
  const form = new FormData();
  form.append('file', args.audio, 'speech.wav');
  form.append('model', SARVAM.model);
  form.append('mode', SARVAM.mode);
  form.append('language_code', sarvamLanguage(args.micLang));
  const keyterms = cleanKeyterms(args.keyterms ?? []);
  if (keyterms.length > 0) form.append('keyterms', JSON.stringify(keyterms));

  const controller = new AbortController();
  const cancel = (): void => controller.abort();
  if (args.signal?.aborted) cancel();
  args.signal?.addEventListener('abort', cancel, { once: true });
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
    args.signal?.removeEventListener('abort', cancel);
    clearTimeout(timer);
  }
}
