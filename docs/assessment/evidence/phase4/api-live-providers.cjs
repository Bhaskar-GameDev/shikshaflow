// Live site, phone-only mode, made-up keys saved in this throwaway browser only:
// does each AI and speech service get called, and does the app fall back cleanly?
const { chromium } = require('playwright');
const URL = 'https://shikshaflow-three.vercel.app/';
const log = (...a) => console.log(...a);
(async () => {
  const browser = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY }, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  const net = [];
  const watch = /googleapis|groq\.com|sarvam|\/api\/proxy/;
  page.on('response', (r) => { if (watch.test(r.url())) net.push(`${r.status()} ${r.request().method()} ${r.url().split('?')[0].replace(URL, '/').slice(0, 95)}`); });
  page.on('requestfailed', (r) => { if (watch.test(r.url())) net.push(`NO ANSWER ${r.url().split('?')[0].slice(0, 80)} ${r.failure()?.errorText}`); });
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy|CORS/.test(m.text())) log('BROWSER BLOCKED:', m.text().slice(0, 220)); });
  page.on('pageerror', (e) => log('PAGEERROR', e.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => { const k = 'shikshaflow.settings.v1'; const s = JSON.parse(localStorage.getItem(k) || '{}'); localStorage.setItem(k, JSON.stringify({ ...s, geminiKey: 'made-up-gemini-key', groqKey: 'gsk_made_up_groq_key', sarvamKey: 'made-up-sarvam-key' })); });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Lakshmi/ }).first().click();
  for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(1500);

  const box = page.getByPlaceholder(/./).first();
  if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Type instead' }).first().click();
  await page.getByPlaceholder(/./).first().fill('Ravi Kumar aur Sita absent, 38 present, MDM 38');
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.waitForTimeout(9000);
  let body = await page.locator('body').innerText();
  log('COMMAND review correct:', /Ravi Kumar/.test(body) && /Sita Devi/.test(body));
  log('COMMAND handled:', (body.match(/[^\n]*(rejected|used the offline)[^\n]*/g) || []).slice(0, 2));
  log('COMMAND network:', net.splice(0));

  const cancel = page.getByRole('button', { name: /^(Cancel|Discard)/ }).first();
  if (await cancel.count()) await cancel.click();
  await page.waitForTimeout(500);
  const mic = page.getByRole('button', { name: /Speak an update/ }).first();
  log('mic button present:', await mic.count());
  if (await mic.count()) {
    await mic.click();
    await page.waitForTimeout(3500);
    const stop = page.getByRole('button', { name: /Tap to finish/ });
    log('recording started:', await stop.count() > 0);
    if (await stop.count()) await stop.click();
    await page.waitForTimeout(10000);
    body = await page.locator('body').innerText();
    log('VOICE message:', (body.match(/[^\n]*(microphone didn|could not be turned|Sarvam|Switched)[^\n]*/g) || []).slice(0, 3));
    log('VOICE network:', net.splice(0));
  }
  await browser.close();
})().catch((e) => { console.log('SCRIPT FAILED', e.message.slice(0, 600)); process.exit(1); });
