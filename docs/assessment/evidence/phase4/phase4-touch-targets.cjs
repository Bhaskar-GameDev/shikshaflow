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
  log('pointer coarse:', await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'ua ios:', await page.evaluate(() => /iPhone/.test(navigator.userAgent)));
  await page.getByRole('button', { name: /Rao Sir/ }).first().click();
  for (const d of '9999') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(700);
  await page.evaluate(() => document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a[href^="sms:"]')) e.preventDefault(); }, true));
  log('OVERVIEW small:', JSON.stringify(await measure(page, '[role=dialog][aria-label="School overview"]')));
  await page.screenshot({ path: 'm-overview.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  log('HEADER small:', JSON.stringify(await measure(page, 'header')));

  // Menu
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.waitForTimeout(200);
  await page.locator('summary', { hasText: 'Demo data and reset' }).click();
  log('MENU small:', JSON.stringify(await measure(page, '[role=dialog][aria-label="Menu"]')));
  await page.screenshot({ path: 'm-menu.png' });
  await page.getByRole('button', { name: 'Staff and PINs' }).click();
  await page.waitForTimeout(500);
  log('STAFF small:', JSON.stringify(await measure(page, '[role=dialog][aria-label="Staff and PINs"]')));
  await page.screenshot({ path: 'm-staff.png' });
  await page.getByRole('button', { name: /^Remove Ramesh/ }).click();
  await page.waitForTimeout(300);
  log('CONFIRM small:', JSON.stringify(await measure(page, '[role=alertdialog]')));
  await page.screenshot({ path: 'm-confirm.png' });
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('[aria-label="Staff and PINs"]').getByRole('button', { name: 'Close' }).click();

  // Manage
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Classes and students' }).click();
  await page.waitForTimeout(500);
  const manage = '[role=dialog][aria-label="Manage classes and students"]';
  log('MANAGE students small:', JSON.stringify(await measure(page, manage)));
  await page.screenshot({ path: 'm-manage-students.png' });
  for (const t of ['Subjects', 'Tabs & Cols', 'Classes']) {
    await page.locator(manage).getByRole('tab', { name: t }).click();
    await page.waitForTimeout(200);
    log(`MANAGE ${t} small:`, JSON.stringify(await measure(page, manage)));
    await page.screenshot({ path: `m-manage-${t.replace(/\W+/g, '')}.png` });
  }
  await page.locator(manage).getByRole('button', { name: 'Close' }).first().click();

  // Activity log
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Activity log' }).click();
  await page.waitForTimeout(500);
  log('ACTIVITY small:', JSON.stringify(await measure(page, '[role=dialog][aria-label="Activity log"]')));
  await page.screenshot({ path: 'm-activity.png' });
  await page.keyboard.press('Escape');

  // Settings
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.waitForTimeout(500);
  log('SETTINGS small:', JSON.stringify(await measure(page, 'form[role=dialog]')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // Register panel (phone)
  await page.getByRole('button', { name: /Full register/ }).click();
  await page.waitForTimeout(400);
  const panel = '[role=dialog][aria-label="Live register"]';
  log('REGISTER small:', JSON.stringify((await measure(page, panel)).slice(0, 40)));
  await page.screenshot({ path: 'm-register.png' });
  // column header buttons visible?
  log('REGISTER header buttons opacity:', await page.locator(panel).locator('thead th').nth(2).locator('span.inline-flex').first().evaluate((el) => getComputedStyle(el).opacity));
  await page.locator(panel).getByRole('tab', { name: /Reports/ }).click();
  await page.waitForTimeout(300);
  log('REPORTS small:', JSON.stringify(await measure(page, panel)));
  await page.screenshot({ path: 'm-reports.png', fullPage: false });
  // SMS: two identical messages -> bulk link, iOS format
  await page.locator(panel).getByRole('tab', { name: /SMS Queue/ }).click();
  for (const [n, p] of [['Ravi Kumar', '9876543210'], ['Sita Devi', '9000000002']]) {
    await page.locator(panel).getByRole('button', { name: 'Compose SMS' }).click();
    await page.locator(panel).locator('#sms-name').fill(n);
    await page.locator(panel).locator('#sms-phone').fill(p);
    await page.locator(panel).locator('#sms-body').fill('School is closed tomorrow.');
    await page.locator(panel).getByRole('button', { name: 'Queue SMS' }).click();
    await page.waitForTimeout(200);
  }
  const q = page.locator(panel).locator('section[aria-label="SMS queue"]');
  log('SMS single href (iOS):', await q.locator('li').first().getByRole('link').getAttribute('href'));
  const bulk = q.getByRole('link', { name: /Open all 2 drafts/ });
  log('SMS bulk href (iOS):', await bulk.getAttribute('href'));
  await bulk.click({ noWaitAfter: true });
  await page.waitForTimeout(300);
  log('SMS after bulk tap:', await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.smsQueue.v1')).map((m) => m.status).join(',')), '| banner:', (await q.locator('[role=group]').first().innerText()).replace(/\n+/g, ' / '));
  log('SMS small:', JSON.stringify(await measure(page, panel)));
  await page.screenshot({ path: 'm-sms.png' });
  await q.getByRole('button', { name: 'Not yet' }).first().click();
  await page.waitForTimeout(200);
  log('SMS after bulk Not yet:', await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.smsQueue.v1')).map((m) => m.status).join(',')));
  await q.getByRole('link', { name: /Open all 2 drafts/ }).click({ noWaitAfter: true });
  await page.waitForTimeout(200);
  await q.getByRole('button', { name: 'Yes, all sent' }).click();
  await page.waitForTimeout(200);
  log('SMS after Yes, all sent:', await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.smsQueue.v1')).map((m) => m.status).join(',')));
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
