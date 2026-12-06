/**
 * How clearly the speech stood out from the room (SF-24).
 *
 * The old "ambient noise" meter was a random number, and a saved "noisy classroom" switch made the
 * app reject even typed commands. A phone microphone cannot report true sound level (dB SPL)
 * without calibration, so the app now measures what actually matters for transcription: how far
 * the speech rose above the background in the same recording (signal-to-noise ratio).
 *
 * The recording is cut into 50 ms frames. The quiet frames (15th percentile) are the background,
 * the loud ones (90th percentile) are the voice. Both are in dBFS (0 = the loudest the mic
 * records), so only their difference is meaningful.
 */

export interface SignalLevel {
  /** Background level, dBFS. */
  floorDb: number;
  /** Speech level, dBFS. */
  speechDb: number;
  /** speechDb - floorDb. */
  snrDb: number;
  /** True for demo playback (no real recording). */
  simulated?: boolean;
}

/** Below this, background noise is about as loud as the voice: transcripts come back garbled. */
export const MIN_SNR_DB = 10;

const FRAME_MS = 50;
const SILENCE_DBFS = -90;

const toDb = (rms: number): number => (rms > 0 ? Math.max(SILENCE_DBFS, 20 * Math.log10(rms)) : SILENCE_DBFS);

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return SILENCE_DBFS;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[i];
}

export function measureSignal(chunks: Float32Array[], sampleRate: number): SignalLevel | null {
  const frame = Math.max(1, Math.round((sampleRate * FRAME_MS) / 1000));
  const levels: number[] = [];
  let sum = 0;
  let n = 0;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      sum += c[i] * c[i];
      if (++n === frame) {
        levels.push(toDb(Math.sqrt(sum / n)));
        sum = 0;
        n = 0;
      }
    }
  }
  // Under half a second of audio says nothing reliable about the room.
  if (levels.length < 10) return null;
  levels.sort((a, b) => a - b);
  const floorDb = percentile(levels, 0.15);
  const speechDb = percentile(levels, 0.9);
  return { floorDb: round(floorDb), speechDb: round(speechDb), snrDb: round(speechDb - floorDb) };
}

const round = (v: number): number => Math.round(v * 10) / 10;
