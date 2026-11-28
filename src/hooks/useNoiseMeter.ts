import { useEffect, useRef, useState } from 'react';

/**
 * Simulated ambient-noise meter. A quiet room idles around 35 dB, speaking
 * nudges it up, and the "noisy classroom" switch pushes it past the 70 dB
 * rejection limit. The value is a simulation for demos - it is labelled as
 * such in the UI and does not read the real microphone level.
 */
export function useNoiseMeter(noisy: boolean, listening: boolean): number {
  const [db, setDb] = useState(noisy ? 84 : 36);
  const target = useRef(db);

  useEffect(() => {
    const tick = (): void => {
      const centre = noisy ? 84 : listening ? 47 : 36;
      const spread = noisy ? 7 : listening ? 6 : 4;
      target.current = centre + (Math.random() * 2 - 1) * spread;
      setDb((prev) => Math.round((prev + (target.current - prev) * 0.55) * 10) / 10);
    };
    tick();
    const id = window.setInterval(tick, 320);
    return () => window.clearInterval(id);
  }, [noisy, listening]);

  return db;
}
