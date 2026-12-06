/**
 * SheetJS is about a third of the app's JavaScript and is only needed to open or save Excel/CSV
 * files, so it is loaded on demand (SF-33). It is fetched in the background shortly after start-up
 * (and cached by the service worker), so it is usually ready before anyone taps Export.
 */
type XlsxIO = typeof import('./xlsxIO');

let mod: XlsxIO | null = null;
let pending: Promise<XlsxIO> | null = null;

export function loadXlsx(): Promise<XlsxIO> {
  pending ??= import('./xlsxIO').then((m) => (mod = m)).catch((e) => {
    pending = null;
    throw e;
  });
  return pending;
}

/** The module if it has already loaded (it always has after a file was opened). */
export function xlsxIfLoaded(): XlsxIO | null {
  return mod;
}

export function preloadXlsx(): void {
  const start = (): void => void loadXlsx().catch(() => undefined);
  const w = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(start, { timeout: 4000 });
  else setTimeout(start, 1500);
}
