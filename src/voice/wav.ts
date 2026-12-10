/**
 * Audio helpers for speech-to-text: recordings become 16 kHz, 16-bit, mono PCM in a WAV container.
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
    const tap = (t: number): number => {
      const x = 2 * Math.PI * fc * t;
      const sinc = t === 0 ? 1 : Math.sin(x) / x;
      return sinc * (0.54 + 0.46 * Math.cos((Math.PI * t) / half));
    };
    if (Number.isInteger(ratio)) {
      // 48 kHz (ratio 3) and 32 kHz (ratio 2), what most phones record at: every output sample
      // sits exactly on an input sample, so every one of them uses the same weights. Working them
      // out once instead of per tap saves ~20 million sine calls on a 25-second recording.
      const weights = new Float64Array(2 * half + 1);
      for (let t = -half; t <= half; t++) weights[t + half] = tap(t);
      for (let i = 0; i < length; i++) {
        const center = i * ratio;
        const from = Math.max(0, center - half);
        const to = Math.min(input.length - 1, center + half);
        let sum = 0;
        let weight = 0;
        for (let k = from; k <= to; k++) {
          const w = weights[k - center + half];
          sum += input[k] * w;
          weight += w;
        }
        out[i] = weight !== 0 ? sum / weight : 0;
      }
      return out;
    }
    for (let i = 0; i < length; i++) {
      const center = i * ratio;
      const from = Math.max(0, Math.ceil(center - half));
      const to = Math.min(input.length - 1, Math.floor(center + half));
      let sum = 0;
      let weight = 0;
      for (let k = from; k <= to; k++) {
        const w = tap(k - center);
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

/**
 * Drops the silence before the first and after the last speech, keeping `padMs` on each side, so
 * less audio is uploaded and transcribed. 50 ms frames count as speech above `threshold` (RMS).
 * A recording with no frame above the threshold is returned unchanged.
 */
export function trimSilence(samples: Float32Array, threshold: number, padMs = 300, rate = TARGET_RATE): Float32Array {
  const frame = Math.max(1, Math.round(rate * 0.05));
  let first = -1;
  let last = -1;
  for (let f = 0; f < samples.length; f += frame) {
    if (rms(samples.subarray(f, f + frame)) > threshold) {
      if (first < 0) first = f;
      last = Math.min(samples.length, f + frame);
    }
  }
  if (first < 0) return samples;
  const pad = Math.round((rate * padMs) / 1000);
  return samples.subarray(Math.max(0, first - pad), Math.min(samples.length, last + pad));
}

/**
 * Cuts 16 kHz samples into pieces of at most `maxSeconds`, for services that cap one request's
 * length (Sarvam: 30 s). Each cut is made at the quietest 50 ms in the last two seconds before the
 * limit, so a word is not split in half where it can be avoided.
 */
export function splitSamples(samples: Float32Array, maxSeconds: number, rate = TARGET_RATE): Float32Array[] {
  const max = Math.floor(maxSeconds * rate);
  if (samples.length <= max) return [samples];
  const frame = Math.round(rate * 0.05);
  const out: Float32Array[] = [];
  let start = 0;
  while (samples.length - start > max) {
    let cut = start + max;
    let quietest = Infinity;
    for (let f = start + max - frame; f >= Math.max(start + 1, start + max - 2 * rate); f -= frame) {
      const level = rms(samples.subarray(f, f + frame));
      if (level < quietest) {
        quietest = level;
        cut = f;
      }
    }
    out.push(samples.subarray(start, cut));
    start = cut;
  }
  out.push(samples.subarray(start));
  return out;
}

/** Root-mean-square level of a chunk, 0..1. */
export function rms(chunk: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
  return chunk.length > 0 ? Math.sqrt(sum / chunk.length) : 0;
}
