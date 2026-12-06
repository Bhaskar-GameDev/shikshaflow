// With a (made-up) Gemini key saved on this browser only, does the live site try the AI and fall back cleanly?
const { chromium } = require('playwright');
const URL = 'https://shikshaflow-three.vercel.app/';
const log = (...a) => console.log(...a);
(async () => {
  const browser = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY } });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  const net = [];
  page.on('request', (r) => { if (/googleapis|groq\.com/.test(r.url())) net.push(`SENT ${r.method()} ${r.url().split('?')[0].slice(0, 110)} key-in-header=${!!r.headers()['x-goog-api-key']}`); });
  page.on('response', (r) => { if (/googleapis|groq\.com/.test(r.url())) net.push(`ANSWER ${r.status()}`); });
  page.on('requestfailed', (r) => { if (/googleapis|groq\.com/.test(r.url())) net.push(`NO ANSWER ${r.failure()?.errorText}`); });
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/.test(m.text())) log('CSP', m.text().slice(0, 200)); });
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => { const k = 'shikshaflow.settings.v1'; const s = JSON.parse(localStorage.getItem(k) || '{}'); localStorage.setItem(k, JSON.stringify({ ...s, geminiKey: 'made-up-key-for-a-routing-test' })); });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Lakshmi/ }).first().click();
  for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(1200);
  const box = page.getByPlaceholder(/./).first();
  if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Type instead' }).first().click();
  await page.getByPlaceholder(/./).first().fill('Ravi Kumar aur Sita absent, 38 present, MDM 38');
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.waitForTimeout(9000);
  const det = page.getByText('Details for troubleshooting');
  if (await det.count()) { await det.first().click(); await page.waitForTimeout(300); }
  const body = await page.locator('body').innerText();
  log('review has Ravi Kumar + Sita Devi:', /Ravi Kumar/.test(body) && /Sita Devi/.test(body));
  log('how it was handled:', (body.match(/[^\n]*(Gemini|Groq|on-device|On-device|AI key|parser)[^\n]*/g) || []).slice(0, 8));
  log('AI network:', net);
  await browser.close();
})().catch((e) => { console.log('SCRIPT FAILED', e.message.slice(0, 500)); process.exit(1); });
