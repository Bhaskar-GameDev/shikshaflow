import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorkbook } from '../data/defaultWorkbook';
import { GEMINI, parseWithGemini } from './geminiParser';
import { runPipeline } from './pipeline';
import { inspectWorkbook } from './schema';

const wb = createDefaultWorkbook('6A');
wb.sheets[0].rows = ['Ravi Kumar', 'Sita Devi', 'Arjun Reddy'].map((n, i) => ({ Roll_No: String(i + 1), Student_Name: n, Parent_Phone: '9', Status: '', Last_Updated: '' }));
const schema = inspectWorkbook(wb);

const intentJson = {
  language: 'hi', classLabel: null, absentees: ['Sita'], presentNames: [], allPresent: false, presentCount: null, absentCount: null,
  mdmCount: 30, marks: null, diary: null, smsTargets: [], smsAllAbsent: false,
};
const geminiReply = (obj: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe('Gemini command parser', () => {
  it('sends the key header, JSON mode and the workbook schema, and validates the reply', async () => {
    const fetchMock = vi.fn(async () => geminiReply(intentJson));
    vi.stubGlobal('fetch', fetchMock);
    const intent = await parseWithGemini({ transcript: 'Sita absent, MDM 30', schema, classLabel: '6A', apiKey: 'AIza_test' });
    expect(intent.absentees).toEqual(['Sita']);
    expect(intent.mdmCount).toBe(30);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(GEMINI.url(GEMINI.defaultModel));
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza_test');
    const body = JSON.parse(init.body as string);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(body.systemInstruction.parts[0].text).toContain('MDM_Log');
  });

  it('explains a rejected key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 })));
    await expect(parseWithGemini({ transcript: 'x', schema, classLabel: '6A', apiKey: 'bad' })).rejects.toThrow('API key rejected (400)');
  });

  it('rejects a reply that breaks the schema', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiReply({ ...intentJson, absentees: 'Sita' })));
    await expect(parseWithGemini({ transcript: 'x', schema, classLabel: '6A', apiKey: 'k' })).rejects.toThrow('broke the schema');
  });
});

describe('Gemini busy handling', () => {
  const busy = () => new Response(JSON.stringify({ error: { message: 'The model is overloaded. Please try again later.' } }), { status: 503 });
  const args = { transcript: 'Sita absent, MDM 30', schema, classLabel: '6A', apiKey: 'k' };

  it('retries once when Gemini is busy, then succeeds', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(busy()).mockResolvedValueOnce(geminiReply(intentJson));
    vi.stubGlobal('fetch', fetchMock);
    expect((await parseWithGemini(args)).mdmCount).toBe(30);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('moves to the next model when the first stays busy', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(geminiReply(intentJson));
    vi.stubGlobal('fetch', fetchMock);
    await parseWithGemini(args);
    const urls = (fetchMock.mock.calls as unknown as [string][]).map((c) => c[0]);
    expect(urls[2]).toBe(GEMINI.url(GEMINI.fallbackModels[0]));
  });

  it('hands over to the next model when one gives no answer in time', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn((url: string, init: RequestInit) =>
        url === GEMINI.url(GEMINI.defaultModel)
          ? new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
          : Promise.resolve(geminiReply(intentJson)),
      );
      vi.stubGlobal('fetch', fetchMock);
      let info: { model: string; ms: number } | null = null;
      const pending = parseWithGemini({ ...args, onAnswered: (i) => (info = i) });
      await vi.advanceTimersByTimeAsync(GEMINI.timeoutMs + 10);
      expect((await pending).mdmCount).toBe(30);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(info).toEqual({ model: GEMINI.fallbackModels[0], ms: expect.any(Number) });
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks again without the thinking setting when a model refuses it', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Thinking level is not supported for this model.' } }), { status: 400 }))
      .mockResolvedValueOnce(geminiReply(intentJson));
    vi.stubGlobal('fetch', fetchMock);
    expect((await parseWithGemini({ ...args, model: 'old-flash' })).mdmCount).toBe(30);
    const bodies = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map((c) => JSON.parse(c[1].body as string));
    expect(bodies[0].generationConfig.thinkingConfig).toBeDefined();
    expect(bodies[1].generationConfig.thinkingConfig).toBeUndefined();
  });

  it('does not retry a rejected key', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(parseWithGemini(args)).rejects.toThrow('API key rejected');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('pipeline parser order', () => {
  const input = { transcript: 'Sita absent, MDM 2', workbook: wb, signal: null, confidence: null, groqKey: '', groqModel: 'm', online: true };

  it('uses Gemini first when its key is set', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => geminiReply({ ...intentJson, mdmCount: 2 })));
    const r = await runPipeline({ ...input, geminiKey: 'k' });
    expect(r.kind === 'staged' && r.source).toBe('gemini');
  });

  it('sends the entire multi-class input and identifies the class for this request', async () => {
    const originalTranscript = '6A mein Sita absent, 3B mein Aarav present';
    const segment = '6A mein Sita absent';
    const request = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.contents[0].parts[0].text).toContain(originalTranscript);
      expect(body.systemInstruction.parts[0].text).toContain(segment);
      return geminiReply({ ...intentJson, mdmCount: null });
    });
    vi.stubGlobal('fetch', request);
    expect(await runPipeline({
      ...input, transcript: segment, originalTranscript, geminiKey: 'k',
      context: { date: '2026-11-28', today: '2026-11-28', pending: null, question: null, classSegment: segment },
    })).toMatchObject({ kind: 'staged', source: 'gemini' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('reports a provider failure without staging a local interpretation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    expect(await runPipeline({ ...input, geminiKey: 'k' })).toMatchObject({ kind: 'unavailable', notice: expect.stringContaining('key rejected') });
  });

  it('requires a configured, reachable provider even for a familiar command', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    expect(await runPipeline(input)).toMatchObject({ kind: 'unavailable', notice: expect.stringContaining('Configure') });
    expect(await runPipeline({ ...input, geminiKey: 'k', online: false })).toMatchObject({ kind: 'unavailable', notice: expect.stringContaining('Reconnect') });
    expect(request).not.toHaveBeenCalled();
  });
});
