import { afterEach, describe, expect, it, vi } from 'vitest';
import { concatChunks, encodeWav, resample, toWisprWavBase64, rms } from '/home/user/shikshaflow/src/voice/wav';
import { alignReading, scoreReading, liveStatuses, PASSAGES, demoReadingOf } from '/home/user/shikshaflow/src/lib/reading';
import { assessSignal } from '/home/user/shikshaflow/src/agent/noise';

const log = (...a: unknown[]) => console.log('[INT]', ...a);

function sine(freq: number, rate: number, secs: number): Float32Array {
  const n = Math.round(rate * secs);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

function decodeWav(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
  const rate = v.getUint32(24, true);
  const dataBytes = v.getUint32(40, true);
  const samples = new Float32Array(dataBytes / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = v.getInt16(44 + i * 2, true) / 32768;
  return { riff: tag(0), riffSize: v.getUint32(4, true), wave: tag(8), fmt: tag(12), fmtSize: v.getUint32(16, true), pcm: v.getUint16(20, true), ch: v.getUint16(22, true), rate, byteRate: v.getUint32(28, true), align: v.getUint16(32, true), bits: v.getUint16(34, true), data: tag(36), dataBytes, total: bytes.length, samples };
}

// Goertzel-ish: estimate dominant frequency by zero crossings
function zcFreq(s: Float32Array, rate: number): number {
  let zc = 0;
  for (let i = 1; i < s.length; i++) if ((s[i - 1] < 0) !== (s[i] < 0)) zc++;
  return (zc / 2) / (s.length / rate);
}

describe('WAV encode/resample', () => {
  for (const devRate of [48000, 44100, 16000, 8000, 22050]) {
    it(`1 kHz sine at ${devRate} Hz -> 16 kHz WAV`, () => {
      const src = sine(1000, devRate, 2);
      // split into 4096 chunks like ScriptProcessor
      const chunks: Float32Array[] = [];
      for (let i = 0; i < src.length; i += 4096) chunks.push(src.slice(i, i + 4096));
      const joined = concatChunks(chunks);
      expect(joined.length).toBe(src.length);
      const wav = encodeWav(resample(joined, devRate));
      const d = decodeWav(wav);
      log(devRate, JSON.stringify({ ...d, samples: d.samples.length, freq: zcFreq(d.samples, d.rate).toFixed(1), durS: (d.samples.length / d.rate).toFixed(4), peak: Math.max(...d.samples.slice(0, 20000)).toFixed(4) }));
      expect(d.riff).toBe('RIFF'); expect(d.wave).toBe('WAVE'); expect(d.rate).toBe(16000);
      expect(d.riffSize).toBe(d.total - 8);
      expect(d.byteRate).toBe(32000); expect(d.align).toBe(2); expect(d.bits).toBe(16);
      expect(Math.abs(d.samples.length / 16000 - 2)).toBeLessThan(0.001);
      expect(Math.abs(zcFreq(d.samples, 16000) - 1000)).toBeLessThan(5);
    });
  }
  it('aliasing: 12 kHz tone at 48 kHz (above 8 kHz Nyquist) is not filtered', () => {
    const out = resample(sine(12000, 48000, 1), 48000);
    log('12kHz tone after 48k->16k resample: rms', rms(out).toFixed(4), 'apparent freq', zcFreq(out, 16000).toFixed(0));
  });
  it('upsampling 8k->16k length', () => {
    const out = resample(sine(500, 8000, 1), 8000);
    log('8k->16k len', out.length);
    expect(out.length).toBe(16000);
  });
  it('clipping and empty', () => {
    const d = decodeWav(encodeWav(new Float32Array([2, -2, 0.5])));
    log('clip', Array.from(d.samples).map((x) => x.toFixed(4)));
    expect(encodeWav(new Float32Array(0)).length).toBe(44);
    expect(toWisprWavBase64([], 48000)).toBe(btoa(String.fromCharCode(...encodeWav(new Float32Array(0)))));
  });
  it('base64 of 25 s @16k (max recording) does not blow the stack', () => {
    const b = toWisprWavBase64([sine(300, 48000, 25)], 48000);
    log('25s base64 length', b.length);
    expect(b.length).toBeGreaterThan(1_000_000);
  });
});

describe('reading scoring', () => {
  const cat = PASSAGES[0].text;
  const cases: [string, string, number][] = [
    ['perfect', cat, 60000],
    ['empty', '', 10000],
    ['skip first word', cat.split(' ').slice(1).join(' '), 60000],
    ['repeat words', 'The the cat cat is on the mat. The cat is red. I like the cat.', 60000],
    ['reversed', cat.split(' ').reverse().join(' '), 60000],
    ['only "the"x20', Array(20).fill('the').join(' '), 60000],
    ['garbage long', 'banana '.repeat(50), 60000],
    ['very short duration', cat, 100],
    ['caps/punct', 'THE CAT IS ON THE MAT!!! the cat is red, i like the cat', 30000],
    ['demo reading', demoReadingOf(cat), 15000],
  ];
  for (const [name, heard, ms] of cases) {
    it(name, () => {
      const r = scoreReading(cat, heard, ms);
      log('reading', name, JSON.stringify({ acc: r.accuracy.toFixed(3), wc: r.wordsCorrect, wpm: r.wpm, st: r.statuses.map((s) => s[0]).join('') }));
    });
  }
  it('numbers: passage "two goats" read as "2 goats"', () => {
    const p = PASSAGES.find((x) => x.id === 'l2-farm')!.text;
    const heard = p.replace('two', '2');
    const st = alignReading(p, heard);
    const idx = p.split(/\s+/).indexOf('two');
    log('two vs 2 status:', st[idx]);
  });
  it('wpm math: 14 words in 60s => 14 wpm; 30s => 28', () => {
    expect(scoreReading(cat, cat, 60000).wpm).toBe(14);
    expect(scoreReading(cat, cat, 30000).wpm).toBe(28);
  });
  it('liveStatuses with partial', () => {
    log('live', liveStatuses(cat, 'The cat is on').join(','));
  });
  it('long passage word count vs 25s cap', () => {
    for (const p of PASSAGES) {
      const words = p.text.split(/\s+/).length;
      log('passage', p.id, 'words', words, 'secs@30wpm', (words / 30 * 60).toFixed(0), 'secs@45wpm', (words / 45 * 60).toFixed(0));
    }
  });
});

describe('noise gate with simulated meter ranges', () => {
  it('quiet/listening values never reach 70; noisy always does', () => {
    // centre 36±4 idle, 47±6 listening, 84±7 noisy; smoothed toward target
    log('max listening', 47 + 6, assessSignal('Ravi absent', 53, null).ok, 'min noisy', 84 - 7, assessSignal('Ravi absent', 77, null).ok);
  });
});

describe('Sarvam URL resolution by hostname', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });
  const hosts: [string, string][] = [
    ['https:', 'shikshaflow-three.vercel.app'],
    ['http:', 'localhost'],
    ['http:', '127.0.0.1'],
    ['http:', '192.168.1.5'],
    ['http:', '10.0.0.2'],
    ['http:', '172.17.0.1'],
    ['https:', 'school.example.in'],
    ['http:', '10.example.com'],
    ['file:', ''],
  ];
  for (const [protocol, hostname] of hosts) {
    it(`${protocol}//${hostname} (DEV=false)`, async () => {
      vi.stubEnv('DEV', false as unknown as string);
      vi.stubGlobal('window', { location: { protocol, hostname } });
      const m = await import('/home/user/shikshaflow/src/lib/sarvamTranscribe');
      log('sarvam url', `${protocol}//${hostname}`, '->', m.SARVAM.url);
    });
  }
});

describe('request formats sent over the wire (mock fetch)', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it('Sarvam', async () => {
    vi.stubGlobal('window', { location: { protocol: 'https:', hostname: 'x.vercel.app' } });
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ transcript: ' Ravi nahi aaya ', language_code: 'hi-IN' }), { status: 200 }); });
    const { transcribeWithSarvam } = await import('/home/user/shikshaflow/src/lib/sarvamTranscribe');
    const r = await transcribeWithSarvam({ audio: new Blob([encodeWav(new Float32Array(160)) as BlobPart], { type: 'audio/wav' }), apiKey: 'sk_test', micLang: 'hi-IN' });
    const fd = calls[0].init.body as FormData;
    log('sarvam call', calls[0].url, JSON.stringify(calls[0].init.headers), JSON.stringify([...fd.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `Blob(${(v as File).name},${(v as Blob).size},${(v as Blob).type})`])), JSON.stringify(r));
  });
  it('Sarvam error mapping', async () => {
    vi.stubGlobal('window', { location: { protocol: 'https:', hostname: 'x.vercel.app' } });
    const { transcribeWithSarvam } = await import('/home/user/shikshaflow/src/lib/sarvamTranscribe');
    for (const [status, body] of [[403, { error: { message: 'Invalid API key' } }], [429, {}], [400, { error: { message: 'bad mode' } }], [500, null]] as const) {
      vi.stubGlobal('fetch', async () => new Response(body ? JSON.stringify(body) : 'oops', { status }));
      try { await transcribeWithSarvam({ audio: new Blob(['x']), apiKey: 'k', micLang: 'en-IN' }); } catch (e) { log('sarvam', status, (e as Error).message); }
    }
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    try { await transcribeWithSarvam({ audio: new Blob(['x']), apiKey: 'k', micLang: 'en-IN' }); } catch (e) { log('sarvam TypeError', (e as Error).message); }
  });
  it('Groq STT', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ text: 'Ravi absent', segments: [{ avg_logprob: -0.2, no_speech_prob: 0.1 }] }), { status: 200 }); });
    const { transcribeWithGroq } = await import('/home/user/shikshaflow/src/lib/groqTranscribe');
    for (const lang of ['en-IN', 'hi-IN', 'te-IN', 'ta-IN']) {
      calls.length = 0;
      const r = await transcribeWithGroq({ audio: new Blob(['x'], { type: 'audio/wav' }), apiKey: 'gsk_x', lang });
      const fd = calls[0].init.body as FormData;
      log('groq stt', lang, calls[0].url, JSON.stringify(calls[0].init.headers), JSON.stringify([...fd.entries()].map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 30) : `File(${(v as File).name})`])), JSON.stringify(r));
    }
    for (const status of [403, 413]) {
      vi.stubGlobal('fetch', async () => new Response('{}', { status }));
      try { await transcribeWithGroq({ audio: new Blob(['x']), apiKey: 'k', lang: 'en-IN' }); } catch (e) { log('groq stt', status, (e as Error).message); }
    }
  });
});
