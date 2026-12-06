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
  log('LOGIN small:', JSON.stringify(await measure(page, '#root')));
  await page.getByRole('button', { name: /Lakshmi/ }).first().click();
  log('PIN small:', JSON.stringify(await measure(page, '#root')));
  for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(700);
  log('HOME small (includes VoiceHub, not edited by me):', JSON.stringify(await measure(page, 'main')));
  await page.screenshot({ path: 'm-home.png', fullPage: true });
  // Students modal
  const studentsBtn = page.getByRole('button', { name: /Students/ }).first();
  if (await studentsBtn.count()) {
    await studentsBtn.click();
    await page.waitForTimeout(500);
    const dlg = '[role=dialog][aria-label="Students"]';
    if (await page.locator(dlg).count()) {
      log('STUDENTS small:', JSON.stringify((await measure(page, dlg)).slice(0, 10)));
      await page.screenshot({ path: 'm-students.png' });
      await page.locator(dlg).locator('li button').first().click();
      await page.waitForTimeout(300);
      log('PROFILE small:', JSON.stringify(await measure(page, '[role=dialog]')));
      await page.screenshot({ path: 'm-profile.png' });
      await page.keyboard.press('Escape');
    } else log('students dialog not found');
  }
  // Manual attendance
  const att = page.getByRole('button', { name: /attendance/i }).first();
  log('attendance button:', await att.innerText().catch(() => 'none'));
  // Manage: class rename Escape cancels the rename only (headteacher)
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Log out/ }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Rao Sir/ }).first().click();
  for (const d of '9999') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(700);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Classes and students' }).click();
  await page.waitForTimeout(500);
  const manage = page.locator('[role=dialog][aria-label="Manage classes and students"]');
  await manage.getByRole('tab', { name: 'Classes' }).click();
  await manage.getByRole('button', { name: 'Rename Class 3B' }).click();
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  log('MANAGE after Escape in rename: modal open', await manage.count(), 'rename input open', await manage.locator('input[aria-label^="New name for Class"]').count());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  log('MANAGE after second Escape: modal open', await manage.count());
  // Tabs & cols: remove a filled column asks
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Classes and students' }).click();
  await page.waitForTimeout(400);
  await manage.getByRole('tab', { name: 'Tabs & Cols' }).click();
  await manage.getByRole('button', { name: 'Remove column Parent_Phone' }).click();
  await page.waitForTimeout(200);
  log('COLUMN confirm:', (await page.locator('[role=alertdialog]').innerText().catch(() => 'NONE')).replace(/\n+/g, ' / '));
  // is the confirm fully on screen (not clipped by the modal)?
  log('COLUMN confirm box:', JSON.stringify(await page.locator('[role=alertdialog]').boundingBox()), 'viewport', JSON.stringify(page.viewportSize()));
  await page.screenshot({ path: 'm-colconfirm.png' });
  await page.mouse.click(10, 10); // backdrop of the confirm
  await page.waitForTimeout(200);
  log('after backdrop tap: confirm', await page.locator('[role=alertdialog]').count(), 'manage', await manage.count());
  await manage.getByRole('button', { name: 'Remove column Student_Name' }).click();
  await page.waitForTimeout(300);
  log('core column: confirm count', await page.locator('[role=alertdialog]').count(), '| toast:', await page.locator('[role=status][aria-live]').innerText().catch(() => ''));
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
