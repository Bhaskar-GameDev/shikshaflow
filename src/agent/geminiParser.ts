import { aiRoute } from '../lib/schoolServer';
import { detectLanguage } from './localParser';
import { buildSystemPrompt, coerceIntent, IntentSchemaError, userMessage, type ParserTurnContext } from './groqParser';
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
  /**
   * A fixed Flash model rather than `gemini-flash-latest`: the alias moves to each new release, and
   * a newer release that thinks longer by default made commands miss the time limit.
   * Override with VITE_GEMINI_MODEL.
   */
  defaultModel: ((import.meta.env as Record<string, string | undefined>).VITE_GEMINI_MODEL ?? '').trim() || 'gemini-3.8-flash',
  /**
   * Tried in order when the model above is busy (503), rate-limited (429), not available (404)
   * or too slow. Names that don't exist for an account are simply skipped.
   */
  fallbackModels: ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest'],
  /**
   * Reading a register command needs little reasoning, and thinking is most of the wait.
   * `low` is the lowest level every current Flash model accepts.
   */
  thinkingLevel: 'low',
  /** One model's turn; a slower answer hands over to the next model. */
  timeoutMs: 8000,
  /** Whole budget for all retries and fallbacks, kept inside the pipeline's 20 s limit. */
  totalBudgetMs: 18000,
  retryDelayMs: 800,
} as const;

/** Models that refused the thinking setting with a 400; they are asked again without it. */
const noThinkingConfig = new Set<string>();

/** An HTTP failure from Gemini, with the status so the caller can decide to retry. */
class GeminiHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The 400 complained about the thinking setting, which this model does not take. */
    readonly thinkingRejected = false,
  ) {
    super(message);
  }
}

/** One model gave no answer within its share of the time. */
class GeminiTimeout extends Error {
  constructor(readonly ms: number) {
    super('timed out');
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface GeminiArgs {
  transcript: string;
  schema: WorkbookSchema;
  classLabel: string;
  apiKey: string;
  model?: string;
  context?: ParserTurnContext;
  /** Told which model answered and how long the whole Gemini step took. */
  onAnswered?: (info: { model: string; ms: number }) => void;
}

/**
 * Asks Gemini, riding out busy periods: a 5xx is retried once after a short pause, and a busy,
 * rate-limited, missing or slow model hands over to the next model in GEMINI.fallbackModels.
 * A rejected key or a bad answer fails at once (another model would not help).
 */
export async function parseWithGemini(args: GeminiArgs): Promise<ParsedIntent> {
  const first = args.model?.trim() || GEMINI.defaultModel;
  const models = [first, ...GEMINI.fallbackModels.filter((m) => m !== first)];
  const started = Date.now();
  const tried: string[] = [];
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = GEMINI.totalBudgetMs - (Date.now() - started);
      if (left <= 0) break;
      try {
        const intent = await callGemini(args, model, Math.min(GEMINI.timeoutMs, left));
        args.onAnswered?.({ model, ms: Date.now() - started });
        return intent;
      } catch (err) {
        if (err instanceof GeminiTimeout) {
          tried.push(`${model}: no answer in ${Math.round(err.ms / 1000)} s`);
          break;
        }
        if (!(err instanceof GeminiHttpError)) throw err;
        if (err.status === 400 && err.thinkingRejected && !noThinkingConfig.has(model)) {
          noThinkingConfig.add(model);
          continue;
        }
        const busy = err.status >= 500;
        if (busy && attempt === 0) {
          await sleep(GEMINI.retryDelayMs);
          continue;
        }
        if (busy || err.status === 429 || err.status === 404) {
          tried.push(`${model}: ${err.message}`);
          break;
        }
        throw err;
      }
    }
  }
  throw new Error(tried.length > 0 ? `busy, unavailable or slow right now (${tried.join('; ')}) - try again in a minute` : 'took too long');
}

async function callGemini(args: GeminiArgs, model: string, timeoutMs: number): Promise<ParsedIntent> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const route = aiRoute('gemini', args.apiKey, { url: GEMINI.url(model), headers: { [GEMINI.keyHeader]: args.apiKey } }, model);
    const res = await fetch(route.url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...route.headers },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystemPrompt(args.schema, args.classLabel, args.context) }] },
        contents: [{ role: 'user', parts: [{ text: userMessage(args.transcript) }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 4096,
          responseMimeType: 'application/json',
          ...(noThinkingConfig.has(model) ? {} : { thinkingConfig: { thinkingLevel: GEMINI.thinkingLevel } }),
        },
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
              ? 'model not found (404)'
              : res.status === 429
                ? 'rate limit reached (429)'
                : res.status >= 500
                  ? `servers busy (${res.status})`
                  : `HTTP ${res.status}`;
      throw new GeminiHttpError(reason, res.status, res.status === 400 && /thinking/i.test(detail));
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
    if (err instanceof DOMException && err.name === 'AbortError') throw new GeminiTimeout(timeoutMs);
    if (err instanceof TypeError) throw new Error('network unreachable');
    throw err instanceof Error ? err : new Error('unknown error');
  } finally {
    clearTimeout(timer);
  }
}
