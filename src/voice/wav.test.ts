import { describe, expect, it } from 'vitest';
import { encodeWav, resample, splitSamples, trimSilence } from './wav';

describe('Speech-to-text audio format', () => {
  it('encodes 16 kHz 16-bit mono PCM WAV', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1]));
    const v = new DataView(wav.buffer);
    const tag = (o: number) => String.fromCharCode(...wav.subarray(o, o + 4));
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(6);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([0, 32767, -32768]);
  });

  it('resamples 48 kHz to 16 kHz', () => {
    expect(resample(new Float32Array(48000), 48000).length).toBe(16000);
  });

  // SF-44: sound above the new 8 kHz limit must be filtered out, not folded into the speech band.
  const tone = (hz: number, rate: number, seconds = 0.25): Float32Array => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
  const level = (x: Float32Array): number => Math.sqrt(x.subarray(200, x.length - 200).reduce((n, v) => n + v * v, 0) / (x.length - 400));

  it.each([48000, 44100, 32000])('keeps speech and removes what would alias when going down from %i Hz', (rate) => {
    // A 1 kHz tone (speech band) comes through at full strength: RMS of a sine is 0.707.
    expect(level(resample(tone(1000, rate), rate))).toBeGreaterThan(0.68);
    // A 10 kHz tone cannot exist at 16 kHz. Plain interpolation turned it into a loud 6 kHz tone.
    expect(level(resample(tone(10000, rate), rate))).toBeLessThan(0.03);
    expect(resample(tone(1000, rate), rate).length).toBe(Math.floor(Math.round(rate * 0.25) / (rate / 16000)));
  });

  it('still upsamples an 8 kHz recording', () => {
    const up = resample(tone(500, 8000), 8000);
    expect(up.length).toBe(4000);
    expect(level(up)).toBeGreaterThan(0.68);
  });

  it('leaves a recording within the limit whole', () => {
    const x = new Float32Array(16000 * 10);
    expect(splitSamples(x, 30)).toEqual([x]);
  });

  it('cuts a long recording into pieces within the limit, at a quiet moment, losing nothing', () => {
    // 70 s of loud tone with one silent 100 ms gap at 29 s: the first cut lands in the gap.
    const x = tone(300, 16000, 70);
    x.fill(0, 29 * 16000, 29 * 16000 + 1600);
    const parts = splitSamples(x, 30);
    expect(parts.every((p) => p.length <= 30 * 16000)).toBe(true);
    expect(parts.reduce((n, p) => n + p.length, 0)).toBe(x.length);
    expect(Math.abs(parts[0].length - 29 * 16000)).toBeLessThanOrEqual(1600);
  });

  it('trims the silence around the speech, keeping 0.3 s each side', () => {
    // 2 s quiet, 1 s speech, 1.5 s quiet (the pause that ended the recording).
    const x = new Float32Array(16000 * 4.5);
    x.set(tone(300, 16000, 1), 16000 * 2);
    const t = trimSilence(x, 0.02);
    expect(t.length / 16000).toBeCloseTo(1.6, 1);
    expect(level(t.subarray(4800, 4800 + 16000 - 400))).toBeGreaterThan(0.68);
  });

  it('leaves a recording with no speech unchanged', () => {
    const x = new Float32Array(16000);
    expect(trimSilence(x, 0.02)).toBe(x);
  });
});
