import { MIN_SNR_DB, type SignalLevel } from '../voice/signal';

/**
 * Noise gate: a transcript of speech that barely rose above the classroom noise, or one the speech
 * engine marked as broken, is rejected before it can change the register.
 *
 * Only microphone input is gated (SF-24). Typed text and demo buttons are never rejected for
 * "noise": there was a saved "noisy classroom" switch that made the app refuse typed commands.
 */

export { MIN_SNR_DB };

export const LOW_CONFIDENCE = 0.45;

export const NOISE_MESSAGE = 'Too noisy—hold phone closer. Awaaz clear nahi hai, please repeat.';

// "..." and "…" are NOT garble markers: people (and some engines) write pauses that way, and
// "Ravi absent... Sita absent..." was being rejected.
const GARBLE_MARKERS = /#{2,}|\?{2,}|\[(?:noise|shor|inaudible|unclear)\]|\bk+s+h+h+\b|\bs+h+h+\b/gi;

export interface SignalAssessment {
  ok: boolean;
  reason: 'ambient' | 'garbled' | 'low-confidence' | null;
  detail: string;
}

/**
 * @param signal     how far the speech rose above the background in this recording; null for
 *                   typed text, demo playback without a simulated level, or the browser recogniser
 *                   (which gives no audio)
 * @param confidence speech-recognition confidence (0..1) when the engine reports one, else null
 */
export function assessSignal(transcript: string, signal: SignalLevel | null, confidence: number | null): SignalAssessment {
  if (signal && signal.snrDb < MIN_SNR_DB) {
    return {
      ok: false,
      reason: 'ambient',
      detail: `Voice only ${Math.round(signal.snrDb)} dB above the background (needs ${MIN_SNR_DB} dB)${signal.simulated ? ' · simulated' : ''}`,
    };
  }
  const markers = transcript.match(GARBLE_MARKERS)?.length ?? 0;
  if (markers >= 2) {
    return { ok: false, reason: 'garbled', detail: `Transcript is broken in ${markers} places` };
  }
  if (confidence !== null && confidence > 0 && confidence < LOW_CONFIDENCE) {
    return { ok: false, reason: 'low-confidence', detail: `Speech confidence ${Math.round(confidence * 100)}%` };
  }
  return {
    ok: true,
    reason: null,
    detail: signal ? `Voice ${Math.round(signal.snrDb)} dB above the background` : 'Typed or no audio level available',
  };
}
