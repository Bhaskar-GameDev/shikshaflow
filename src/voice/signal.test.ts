import { describe, expect, it } from 'vitest';
import { measureSignal } from './signal';

const RATE = 16000;
/** `parts`: [seconds, amplitude of a 300 Hz tone, amplitude of white noise]. */
function audio(parts: [number, number, number][], seed = 1): Float32Array[] {
  let x = seed;
  const rand = (): number => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return (x / 2147483648) * 2 - 1;
  };
  const out: Float32Array[] = [];
  let t = 0;
  for (const [sec, tone, noise] of parts) {
    const c = new Float32Array(Math.round(sec * RATE));
    for (let i = 0; i < c.length; i++, t++) c[i] = tone * Math.sin((2 * Math.PI * 300 * t) / RATE) + noise * rand();
    out.push(c);
  }
  return out;
}

describe('measureSignal (SF-24)', () => {
  it('a clear voice in a quiet room is far above the background', () => {
    const s = measureSignal(audio([[0.6, 0, 0.003], [1.5, 0.3, 0.003], [0.6, 0, 0.003]]), RATE)!;
    expect(s.snrDb).toBeGreaterThan(30);
  });

  it('the same voice in a loud room is barely above it', () => {
    const s = measureSignal(audio([[0.6, 0, 0.25], [1.5, 0.3, 0.25], [0.6, 0, 0.25]]), RATE)!;
    expect(s.snrDb).toBeLessThan(10);
  });

  it('does not depend on how loud the phone records overall', () => {
    const quiet = measureSignal(audio([[0.6, 0, 0.002], [1.5, 0.05, 0.002], [0.6, 0, 0.002]]), RATE)!;
    const loud = measureSignal(audio([[0.6, 0, 0.02], [1.5, 0.5, 0.02], [0.6, 0, 0.02]]), RATE)!;
    expect(Math.abs(quiet.snrDb - loud.snrDb)).toBeLessThan(2);
  });

  it('gives no reading for a recording under half a second', () => {
    expect(measureSignal(audio([[0.3, 0.3, 0.01]]), RATE)).toBeNull();
  });
});
