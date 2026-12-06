// Phase 3: CSP clean, lazy screens load, export works, offline reload shows the app (SF-33, SF-37).
const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:4175/';
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  const requests = [];
  page.on('request', (r) => requests.push(new globalThis.URL(r.url()).pathname));
  await page.goto(URL);
  await page.getByRole('button', { name: /Lakshmi/ }).first().click();
  for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(1500);
  console.log('initial JS files:', requests.filter((p) => p.endsWith('.js')).join(', '));
  // Open lazily loaded screens.
  await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Settings/ }).first().click(); await page.waitForTimeout(800);
  console.log('settings dialog open:', await page.getByRole('dialog', { name: /Settings/ }).count());
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Activity/ }).first().click(); await page.waitForTimeout(800);
  console.log('activity dialog open:', await page.getByRole('dialog', { name: /Activity log/ }).count());
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  // Export (SheetJS loads on demand).
  await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForTimeout(300);
  const dl = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await page.getByRole('button', { name: /Download|Export|backup/i }).first().click();
  const d = await dl;
  console.log('export download:', d ? d.suggestedFilename() : 'none');
  // Service worker installed?
  await page.waitForTimeout(1500);
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return r && (r.active ? 'active' : r.installing ? 'installing' : 'waiting'); });
  const cached = await page.evaluate(async () => { const n = await caches.keys(); let c = 0; for (const k of n) c += (await (await caches.open(k)).keys()).length; return { caches: n, entries: c }; });
  console.log('service worker:', sw, JSON.stringify(cached));
  // Offline reload.
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' }).catch((e) => console.log('reload error', e.message));
  await page.waitForTimeout(3500);
  const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 160);
  console.log('offline reload shows:', body);
  await page.screenshot({ path: 'phase3-offline.png' });
  console.log('CSP violations / errors:', errors.filter((e) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(e)));
  await browser.close();
})();
