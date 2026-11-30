import { describe, expect, it } from 'vitest';
import { encodeWav, resample, toBase64 } from './wav';
import { extractText } from './wisprFlow';

describe('Wispr audio format', () => {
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

  it('base64-encodes', () => {
    expect(toBase64(new Uint8Array([72, 105]))).toBe('SGk=');
  });

  it('reads the transcript from the known response shapes', () => {
    expect(extractText({ text: ' Ravi absent ' })).toBe('Ravi absent');
    expect(extractText({ status: 'text', body: { text: 'MDM 40' } })).toBe('MDM 40');
    expect(extractText({ type: 'info', message: 'connected' })).toBeNull();
  });
});
