const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const URL = 'http://localhost:5199/';
const log = (...a) => console.log(...a);
// Every visible control inside `rootSel`: its box, widened by a .tap-pad ::after if it has one.
const measure = (page, rootSel) => page.evaluate((rootSel) => {
  const root = document.querySelector(rootSel);
  if (!root) return ['ROOT NOT FOUND ' + rootSel];
  const out = [];
  for (const el of root.querySelectorAll('button, a[href], select, input:not([type=hidden]), textarea, summary')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    let w = r.width, h = r.height;
    const pad = getComputedStyle(el, '::after');
    if (pad.content && pad.content !== 'none' && pad.position === 'absolute') { w = Math.max(w, parseFloat(pad.width) || 0); h = Math.max(h, parseFloat(pad.height) || 0); }
    // an input inside a <label> is also tappable through the label
    if (w < 43.5 || h < 43.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 32)}" ${Math.round(w)}x${Math.round(h)}`);
  }
  return out;
}, rootSel);
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('PAGEERROR', e.message));
  await page.goto(URL);
  await page.getByRole('button', { name: /Lakshmi/ }).first().click();
  for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: /Take attendance/ }).first().click();
  await page.waitForTimeout(400);
  log('ATTENDANCE small:', JSON.stringify((await measure(page, 'main')).slice(0, 10)));
  await page.getByRole('button', { name: 'Mark absent' }).first().click();
  await page.waitForTimeout(200);
  const review = page.getByRole('button', { name: /Review/ }).first();
  log('review btn', await review.innerText().catch(() => 'none'));
  await review.click();
  await page.waitForTimeout(400);
  log('REVIEW small:', JSON.stringify(await measure(page, '[role=dialog]')));
  log('REVIEW focus inside:', await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')));
  let outside = 0;
  for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); if (!(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')))) outside++; }
  log('REVIEW tabs outside:', outside);
  await page.screenshot({ path: 'm-review.png' });
  await browser.close();
  // desktop screenshot
  const b2 = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p2 = await (await b2.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
  await p2.goto(URL);
  await p2.getByRole('button', { name: /Rao Sir/ }).first().click();
  for (const d of '9999') await p2.getByRole('button', { name: d, exact: true }).click();
  await p2.waitForTimeout(700);
  await p2.keyboard.press('Escape');
  const reg = p2.locator('section[aria-label="Live register"]');
  await reg.getByRole('button', { name: 'Mark Ravi Kumar Absent' }).click();
  await reg.locator('tbody tr').nth(2).hover();
  await p2.screenshot({ path: 'd-register.png' });
  await reg.getByRole('tab', { name: /Reports/ }).click();
  await p2.waitForTimeout(200);
  await p2.screenshot({ path: 'd-reports.png' });
  await b2.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
