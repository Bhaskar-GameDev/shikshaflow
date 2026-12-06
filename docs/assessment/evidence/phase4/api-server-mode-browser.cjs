// Server mode in a real browser: login -> typed command -> AI proxy -> save -> sync; then the mic with a fake microphone.
const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:4198/';
const log = (...a) => console.log(...a);
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  const net = [];
  page.on('response', async (r) => { const u = r.url(); if (/\/api\/(proxy|classes|auth\/login|audit)|sarvam-api|googleapis|groq\.com|sarvam\.ai/.test(u)) net.push(`${r.status()} ${r.request().method()} ${u.replace(URL, '/').slice(0, 80)}`); });
  page.on('pageerror', (e) => log('PAGEERROR', e.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  const first = (await page.locator('body').innerText()).replace(/\n+/g, ' | ');
  log('login screen:', first.slice(0, 260));
  await page.getByRole('button', { name: /Lakshmi/ }).first().click();
  for (const d of '1357') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(2500);
  let body = await page.locator('body').innerText();
  log('after login: class 6A shown =', /6A/.test(body), '| still on login =', /Who is using the phone/.test(body));

  const box = page.getByPlaceholder(/./).first();
  if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Type instead' }).first().click();
  await page.getByPlaceholder(/./).first().fill('Ravi Kumar aur Sita absent, 6 present, MDM 6');
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.waitForTimeout(6000);
  const det = page.getByText('Details for troubleshooting');
  if (await det.count()) { await det.first().click(); await page.waitForTimeout(300); }
  body = await page.locator('body').innerText();
  log('typed command: review has Ravi Kumar + Sita Devi =', /Ravi Kumar/.test(body) && /Sita Devi/.test(body));
  log('typed command handled:', (body.match(/[^\n]*(rejected|Understood by|used the offline|Gemini API|Groq API)[^\n]*/g) || []).slice(0, 4));
  log('network so far:', net.splice(0));

  const save = page.getByRole('button', { name: /^Save/ }).first();
  log('save button:', await save.count() ? await save.innerText() : 'none');
  if (await save.count() && await save.isEnabled()) { await save.click(); await page.waitForTimeout(4000); }
  else { log('save is disabled (this roll call was already saved in an earlier run)'); const c = page.getByRole('button', { name: /^(Cancel|Discard)/ }).first(); if (await c.count()) await c.click(); await page.waitForTimeout(500); }
  body = await page.locator('body').innerText();
  log('after save:', (body.match(/[^\n]*(Saved|saved|Uploaded|waiting)[^\n]*/g) || []).slice(0, 4));
  log('network after save:', net.splice(0));
  const srv = await page.evaluate(async () => { const t = JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find((k) => /server|session/i.test(k)) || '') || '{}'); return Object.keys(sessionStorage); });
  log('session keys:', srv);

  // Voice: Chrome's fake microphone plays a beep. The recording goes to the speech proxy.
  const mic = page.getByRole('button', { name: /Speak an update/ }).first();
  if (await mic.count()) {
    await mic.click();
    await page.waitForTimeout(3500);
    const stop = page.getByRole('button', { name: /Tap to finish/ });
    if (await stop.count()) await stop.click();
    await page.waitForTimeout(9000);
    body = await page.locator('body').innerText();
    log('mic result:', (body.match(/[^\n]*(microphone didn|could not be turned|Sarvam|Switched)[^\n]*/g) || []).slice(0, 4));
    log('network for voice:', net.splice(0));
  } else log('mic button not found');
  await page.screenshot({ path: 'server-mode.png', fullPage: true });
  await browser.close();
})().catch((e) => { console.log('SCRIPT FAILED', e.message.slice(0, 600)); process.exit(1); });
