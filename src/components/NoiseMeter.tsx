import { NOISE_REJECT_DB } from '../agent';

interface NoiseMeterProps {
  db: number;
  noisy: boolean;
  onToggleNoisy: () => void;
}

const SEGMENTS = 18;
const MIN_DB = 25;
const MAX_DB = 95;

/** Live ambient-noise meter (simulated) with the switch that turns the classroom noisy. */
export function NoiseMeter({ db, noisy, onToggleNoisy }: NoiseMeterProps) {
  const lit = Math.round(((Math.min(MAX_DB, Math.max(MIN_DB, db)) - MIN_DB) / (MAX_DB - MIN_DB)) * SEGMENTS);
  const tooLoud = db >= NOISE_REJECT_DB;
  const state = tooLoud ? 'Too noisy' : db >= 55 ? 'Moderate' : 'Quiet';
  const tone = tooLoud ? 'text-danger' : db >= 55 ? 'text-warn-dark' : 'text-confirm-dark';

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="label">Ambient noise · simulated</span>
        <span className={`text-sm font-bold tabular-nums ${tone}`} aria-live="off">
          {Math.round(db)} dB · {state}
        </span>
      </div>
      <div
        className="mt-1.5 flex h-5 items-end gap-[3px]"
        role="meter"
        aria-label="Ambient noise level"
        aria-valuemin={MIN_DB}
        aria-valuemax={MAX_DB}
        aria-valuenow={Math.round(db)}
        aria-valuetext={`${Math.round(db)} decibels, ${state}`}
      >
        {Array.from({ length: SEGMENTS }, (_, i) => {
          const segmentDb = MIN_DB + ((i + 1) / SEGMENTS) * (MAX_DB - MIN_DB);
          const colour = segmentDb >= NOISE_REJECT_DB ? 'bg-danger' : segmentDb >= 55 ? 'bg-warn' : 'bg-confirm';
          return (
            <span
              key={i}
              className={`flex-1 rounded-sm transition-all duration-200 ${i < lit ? colour : 'bg-slate-200'}`}
              style={{ height: `${45 + (i / SEGMENTS) * 55}%` }}
            />
          );
        })}
      </div>
      <label className="mt-2 flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={noisy}
          onChange={onToggleNoisy}
          aria-label="Simulate noisy classroom"
        />
        <span
          aria-hidden
          className="relative h-6 w-11 shrink-0 rounded-full bg-slate-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-warn peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400"
        />
        <span className="text-sm font-semibold text-slate-700">Simulate noisy classroom</span>
      </label>
    </div>
  );
}
