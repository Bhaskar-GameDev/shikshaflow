/**
 * Audio helpers for the Wispr Flow API, which takes base64-encoded
 * 16 kHz, 16-bit, mono PCM in a WAV container.
 */

export const TARGET_RATE = 16000;

/** Joins recorded chunks into one buffer. */
export function concatChunks(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Resamples to the target rate with no AudioContext (so it works in tests too).
 *
 * Going down (a phone records at 44.1 or 48 kHz) it low-pass filters first: plain interpolation
 * folds everything above 8 kHz - the hiss of "s" and "sh", fan and traffic noise - back into the
 * speech band as distortion, which costs recognition accuracy (SF-44). The filter is a
 * Hamming-windowed sinc evaluated at each output position, so 44.1 kHz works as well as 48.
 * Going up (an 8 kHz headset) there is nothing to fold, and linear interpolation is used.
 */
export function resample(input: Float32Array, fromRate: number, toRate = TARGET_RATE): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const length = Math.floor(input.length / ratio);
  const out = new Float32Array(length);
  if (ratio > 1) {
    // Cut-off just under the new Nyquist limit, in cycles per input sample.
    const fc = (0.5 / ratio) * 0.92;
    const half = Math.ceil(8 * ratio);
    for (let i = 0; i < length; i++) {
      const center = i * ratio;
      const from = Math.max(0, Math.ceil(center - half));
      const to = Math.min(input.length - 1, Math.floor(center + half));
      let sum = 0;
      let weight = 0;
      for (let k = from; k <= to; k++) {
        const t = k - center;
        const x = 2 * Math.PI * fc * t;
        const sinc = t === 0 ? 1 : Math.sin(x) / x;
        const w = sinc * (0.54 + 0.46 * Math.cos((Math.PI * t) / half));
        sum += input[k] * w;
        weight += w;
      }
      out[i] = weight !== 0 ? sum / weight : 0;
    }
    return out;
  }
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

/** 16-bit mono PCM WAV file bytes. */
export function encodeWav(samples: Float32Array, rate = TARGET_RATE): Uint8Array {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/** Recorded chunks at the device rate -> base64 16 kHz mono WAV, ready for Wispr Flow. */
export function toWisprWavBase64(chunks: Float32Array[], deviceRate: number): string {
  return toBase64(encodeWav(resample(concatChunks(chunks), deviceRate)));
}

/** Root-mean-square level of a chunk, 0..1. */
export function rms(chunk: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
  return chunk.length > 0 ? Math.sqrt(sum / chunk.length) : 0;
}
