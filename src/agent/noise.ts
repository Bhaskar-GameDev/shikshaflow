/** Ambient-noise gate: garbled audio is rejected before it can reach the parser. */

export const NOISE_REJECT_DB = 70;
export const LOW_CONFIDENCE = 0.45;

export const NOISE_MESSAGE = 'Too noisy—hold phone closer. Awaaz clear nahi hai, please repeat.';

const GARBLE_MARKERS = /#{2,}|\?{2,}|\[(?:noise|shor|inaudible|unclear)\]|\bk+s+h+h+\b|\bs+h+h+\b|\.{3,}|…/gi;

export interface SignalAssessment {
  ok: boolean;
  reason: 'ambient' | 'garbled' | 'low-confidence' | null;
  detail: string;
}

/**
 * @param noiseDb    current reading of the ambient noise meter
 * @param confidence speech-recognition confidence (0..1) when the text came from the mic, else null
 */
export function assessSignal(transcript: string, noiseDb: number, confidence: number | null): SignalAssessment {
  if (noiseDb >= NOISE_REJECT_DB) {
    return { ok: false, reason: 'ambient', detail: `Ambient noise ${Math.round(noiseDb)} dB (limit ${NOISE_REJECT_DB} dB)` };
  }
  const markers = transcript.match(GARBLE_MARKERS)?.length ?? 0;
  if (markers >= 2) {
    return { ok: false, reason: 'garbled', detail: `Transcript is broken in ${markers} places` };
  }
  if (confidence !== null && confidence > 0 && confidence < LOW_CONFIDENCE) {
    return { ok: false, reason: 'low-confidence', detail: `Speech confidence ${Math.round(confidence * 100)}%` };
  }
  return { ok: true, reason: null, detail: `Signal clear at ${Math.round(noiseDb)} dB` };
}
