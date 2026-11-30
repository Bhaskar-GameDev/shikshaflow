import { detectLanguage } from './localParser';
import { buildSystemPrompt, coerceIntent, IntentSchemaError } from './groqParser';
import type { WorkbookSchema } from './schema';
import type { ParsedIntent } from './types';

/**
 * Google Gemini as the command "brain". Same contract as the Groq parser: Gemini only extracts
 * meaning from the transcript into one JSON object, which is strictly re-validated by
 * `coerceIntent`; name matching, guardrails and the diff stay deterministic. Any failure falls
 * back to the on-device parser in the pipeline.
 */
export const GEMINI = {
  url: (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
  keyHeader: 'x-goog-api-key',
  /** `gemini-flash-latest` follows Google's current Flash model; override with VITE_GEMINI_MODEL. */
  defaultModel: ((import.meta.env as Record<string, string | undefined>).VITE_GEMINI_MODEL ?? '').trim() || 'gemini-flash-latest',
  timeoutMs: 12000,
} as const;

export interface GeminiArgs {
  transcript: string;
  schema: WorkbookSchema;
  classLabel: string;
  apiKey: string;
  model?: string;
}

export async function parseWithGemini(args: GeminiArgs): Promise<ParsedIntent> {
  const model = args.model?.trim() || GEMINI.defaultModel;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI.timeoutMs);
  try {
    const res = await fetch(GEMINI.url(model), {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', [GEMINI.keyHeader]: args.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystemPrompt(args.schema, args.classLabel) }] },
        contents: [{ role: 'user', parts: [{ text: `Teacher said: """${args.transcript}"""\nReturn the JSON object.` }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 4096, responseMimeType: 'application/json' },
      }),
    });
    if (!res.ok) {
      let detail = '';
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        detail = body.error?.message ?? '';
      } catch {
        /* no JSON body */
      }
      const reason =
        res.status === 400 && /api key/i.test(detail)
          ? 'API key rejected (400)'
          : res.status === 401 || res.status === 403
            ? `API key rejected (${res.status})`
            : res.status === 404
              ? `model "${model}" not found (404) - set VITE_GEMINI_MODEL`
              : res.status === 429
                ? 'rate limit reached (429)'
                : `HTTP ${res.status}`;
      throw new Error(reason);
    }
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => (typeof p.text === 'string' ? p.text : '')).join('') ?? '';
    if (!text.trim()) throw new Error('empty response');
    let parsed: unknown;
    try {
      // Tolerate a ```json fence even though JSON mode should not add one.
      parsed = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
    } catch {
      throw new Error('response was not valid JSON');
    }
    return coerceIntent(parsed, detectLanguage(args.transcript));
  } catch (err) {
    if (err instanceof IntentSchemaError) throw new Error(`response broke the schema: ${err.message}`);
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('timed out');
    if (err instanceof TypeError) throw new Error('network unreachable');
    throw err instanceof Error ? err : new Error('unknown error');
  } finally {
    clearTimeout(timer);
  }
}
