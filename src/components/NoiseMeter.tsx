import { MIN_SNR_DB } from '../agent';
import type { SignalLevel } from '../voice/signal';

interface NoiseMeterProps {
  /** Live microphone level 0..1 while recording. */
  level: number;
  recording: boolean;
  /** Measured from the last recording; null before the first one or for the browser recogniser. */
  last: SignalLevel | null;
}

const SEGMENTS = 18;
/** The bar is full at 40 dB above the background. */
const FULL_SNR = 40;

/**
 * Voice clarity, measured from the microphone (SF-24). While recording: the live input level.
 * After: how far the voice rose above the background noise in that recording. Below
 * MIN_SNR_DB the recording is rejected as too noisy. There is no "simulate noisy classroom"
 * switch any more: it was saved in settings and made the app reject typed commands.
 */
export function NoiseMeter({ level, recording, last }: NoiseMeterProps) {
  const snr = last?.snrDb ?? null;
  const fill = recording ? Math.min(1, level) : snr === null ? 0 : Math.min(1, Math.max(0, snr / FULL_SNR));
  const lit = Math.round(fill * SEGMENTS);
  const tooNoisy = !recording && snr !== null && snr < MIN_SNR_DB;
  const okish = snr !== null && snr < MIN_SNR_DB + 8;
  const state = recording ? 'Listening' : snr === null ? 'Not measured yet' : tooNoisy ? 'Too noisy' : okish ? 'Some noise' : 'Clear';
  const tone = tooNoisy ? 'text-danger' : !recording && okish ? 'text-warn-dark' : 'text-confirm-dark';
  const value = recording ? '' : snr === null ? '' : `${Math.round(snr)} dB above background · `;

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="label">Voice clarity · from the mic</span>
        <span className={`text-sm font-bold tabular-nums ${tone}`} aria-live="off">
          {value}
          {state}
        </span>
      </div>
      <div
        className="mt-1.5 flex h-5 items-end gap-[3px]"
        role="meter"
        aria-label={recording ? 'Microphone level' : 'Voice above background noise, last recording'}
        aria-valuemin={0}
        aria-valuemax={recording ? 100 : FULL_SNR}
        aria-valuenow={recording ? Math.round(level * 100) : Math.round(snr ?? 0)}
        aria-valuetext={state}
      >
        {Array.from({ length: SEGMENTS }, (_, i) => {
          const at = ((i + 1) / SEGMENTS) * FULL_SNR;
          const colour = recording ? 'bg-ink' : at <= MIN_SNR_DB ? 'bg-danger' : at <= MIN_SNR_DB + 8 ? 'bg-warn' : 'bg-confirm';
          return (
            <span
              key={i}
              className={`flex-1 rounded-sm transition-all duration-200 ${i < lit ? colour : 'bg-slate-200'}`}
              style={{ height: `${45 + (i / SEGMENTS) * 55}%` }}
            />
          );
        })}
      </div>
      <p className="mt-1.5 text-xs text-slate-500">
        Measured from each recording: recordings where the voice is less than {MIN_SNR_DB} dB above the classroom noise are rejected.
        Typed commands are never rejected for noise.
      </p>
    </div>
  );
}
