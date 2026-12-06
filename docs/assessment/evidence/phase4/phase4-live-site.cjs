const { chromium } = require('playwright');
const URL = 'https://shikshaflow-three.vercel.app/';
const log = (...a) => console.log(...a);
(async () => {
  const browser = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY } });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const net = [];
  page.on('response', (r) => { const u = r.url(); if (/\/api\/|googleapis|groq|sarvam/.test(u)) net.push(`${r.status()} ${r.request().method()} ${u.replace(URL, '/').slice(0, 90)}`); });
  page.on('requestfailed', (r) => { const u = r.url(); if (/\/api\/|googleapis|groq|sarvam/.test(u)) net.push(`FAILED ${u.slice(0, 90)} ${r.failure()?.errorText}`); });
  page.on('pageerror', (e) => log('PAGEERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') log('CONSOLE', m.text().slice(0, 160)); });
  await page.goto(URL, { waitUntil: 'networkidle' });
  const login = await page.locator('body').innerText();
  log('login screen:', login.replace(/\n+/g, ' | ').slice(0, 500));
  await page.screenshot({ path: 'live-login.png' });
  const lak = page.getByRole('button', { name: /Lakshmi/ }).first();
  if (await lak.count()) {
    await lak.click();
    for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
    await page.waitForTimeout(1200);
    const box = page.getByPlaceholder(/./).first();
    if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Type instead' }).first().click();
    await page.getByPlaceholder(/./).first().fill('Ravi Kumar aur Sita absent, 38 present, MDM 38');
    await page.getByRole('button', { name: 'Review changes' }).click();
    await page.waitForTimeout(2500);
    const body = await page.locator('body').innerText();
    log('review has Ravi Kumar + Sita Devi:', /Ravi Kumar/.test(body) && /Sita Devi/.test(body));
    const det = page.getByText('Details for troubleshooting');
    if (await det.count()) { await det.first().click(); await page.waitForTimeout(300); }
    const after = await page.locator('body').innerText();
    log('how it was handled:', (after.match(/[^\n]*(Gemini|Groq|on-device|On-device|No AI key|AI key|parser)[^\n]*/g) || []).slice(0, 8));
    await page.screenshot({ path: 'live-review.png', fullPage: true });
  }
  log('network:', net);
  await browser.close();
})().catch((e) => { console.log('SCRIPT FAILED', e.message.slice(0, 500)); process.exit(1); });
