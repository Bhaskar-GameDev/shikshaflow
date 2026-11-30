import { afterEach, describe, expect, it, vi } from 'vitest';
import { SARVAM, sarvamLanguage, transcribeWithSarvam } from './sarvamTranscribe';

const audio = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });

afterEach(() => vi.unstubAllGlobals());

describe('Sarvam speech-to-text client', () => {
  it('maps the mic language, leaving English-India to auto-detect', () => {
    expect(['hi-IN', 'te-IN', 'en-IN', 'en-US'].map(sarvamLanguage)).toEqual(['hi-IN', 'te-IN', 'unknown', 'unknown']);
  });

  it('sends the key header, the model, Roman-script mode and the language', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ transcript: ' Ravi nahi aaya, MDM 30 ', language_code: 'hi-IN' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await transcribeWithSarvam({ audio, apiKey: 'sk_test', micLang: 'hi-IN' });
    expect(r).toEqual({ text: 'Ravi nahi aaya, MDM 30', language: 'hi-IN' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SARVAM.url);
    expect((init.headers as Record<string, string>)['api-subscription-key']).toBe('sk_test');
    const form = init.body as FormData;
    expect(form.get('model')).toBe(SARVAM.model);
    expect(form.get('mode')).toBe('translit');
    expect(form.get('language_code')).toBe('hi-IN');
    expect(form.get('file')).toBeInstanceOf(Blob);
  });

  it('explains a rejected key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 403 })));
    await expect(transcribeWithSarvam({ audio, apiKey: 'bad', micLang: 'en-IN' })).rejects.toThrow('Sarvam rejected the API key: Invalid API key');
  });

  it('reports a network or browser block clearly', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(transcribeWithSarvam({ audio, apiKey: 'k', micLang: 'en-IN' })).rejects.toThrow('Could not reach Sarvam');
  });
});
