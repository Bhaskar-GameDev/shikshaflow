const { chromium } = require('/opt/node-tools/node_modules/playwright');
const URL = 'http://localhost:5199/';
const log = (...a) => console.log(...a);
async function login(page, name, pin) {
  await page.goto(URL);
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(600);
}
const inDialog = (page) => page.evaluate(() => {
  const a = document.activeElement;
  const dialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog]')];
  const top = dialogs.filter((d) => d.contains(a)).map((d) => d.getAttribute('aria-label') || d.getAttribute('aria-labelledby'));
  return { tag: a && a.tagName, text: a && (a.textContent || '').trim().slice(0, 30), within: top };
});
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('PAGEERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') log('CONSOLE', m.text().slice(0, 200)); });
  await login(page, 'Rao Sir', '9999');
  // 1. Headteacher overview opens as a dialog: focus inside?
  log('1 after login focus:', JSON.stringify(await inDialog(page)));
  let outside = 0;
  for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); const f = await inDialog(page); if (!f.within.includes('School overview')) outside++; }
  for (let i = 0; i < 10; i++) { await page.keyboard.press('Shift+Tab'); const f = await inDialog(page); if (!f.within.includes('School overview')) outside++; }
  log('1 tab presses that left the dialog:', outside);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  log('1 dialog open after Escape:', await page.locator('[role=dialog][aria-label="School overview"]').count());

  // 2. Menu -> focus, Escape restores focus to Menu button
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.waitForTimeout(200);
  log('2 menu focus:', JSON.stringify(await inDialog(page)));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  log('2 focus after Escape:', JSON.stringify(await inDialog(page)));

  // 3. Staff: remove confirm
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Staff and PINs' }).click();
  await page.waitForTimeout(500);
  const before = await page.locator('[aria-label="Staff and PINs"] li').count();
  await page.getByRole('button', { name: /^Remove Ramesh/ }).click();
  await page.waitForTimeout(200);
  log('3 confirm text:', await page.locator('[role=alertdialog]').innerText());
  log('3 focus:', JSON.stringify(await inDialog(page)));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  log('3 after Escape: confirm open', await page.locator('[role=alertdialog]').count(), 'staff modal open', await page.locator('[aria-label="Staff and PINs"]').count(), 'rows', await page.locator('[aria-label="Staff and PINs"] li').count(), 'of', before);
  log('3 focus restored to:', JSON.stringify(await inDialog(page)));
  await page.getByRole('button', { name: /^Remove Ramesh/ }).click();
  // click on confirm backdrop -> cancels only confirm
  await page.mouse.click(5, 5);
  await page.waitForTimeout(200);
  log('3 after backdrop click: confirm open', await page.locator('[role=alertdialog]').count(), 'staff modal open', await page.locator('[aria-label="Staff and PINs"]').count());
  await page.getByRole('button', { name: /^Remove Ramesh/ }).click();
  await page.locator('[role=alertdialog]').getByRole('button', { name: /^Remove Ramesh/ }).click();
  await page.waitForTimeout(300);
  log('3 after confirm rows:', await page.locator('[aria-label="Staff and PINs"] li').count(), 'of', before);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 4. Load demo confirm
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.locator('summary', { hasText: 'Demo data and reset' }).click();
  await page.getByRole('button', { name: /Load demo classes/ }).click();
  await page.waitForTimeout(200);
  log('4 demo confirm:', await page.locator('[role=alertdialog]').innerText());
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(200);

  // 5. Mark all present
  const reg = page.locator('section[aria-label="Live register"]');
  // Headless Chrome stops delivering input after a real sms: navigation; keep React's onClick but cancel the navigation itself.
  await page.evaluate(() => document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a[href^="sms:"]')) e.preventDefault(); }, true));
  await reg.getByRole('tab', { name: /Attendance/ }).click();
  await reg.getByRole('button', { name: 'Mark Ravi Kumar Absent' }).click();
  await reg.getByRole('button', { name: 'Mark Sita Devi Absent' }).click();
  await page.waitForTimeout(200);
  await reg.getByRole('button', { name: 'Mark all Present' }).click();
  await page.waitForTimeout(200);
  log('5 mark-all confirm:', await page.locator('[role=alertdialog]').innerText());
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(100);
  log('5 after cancel absent pill:', await reg.locator('span', { hasText: /^\d+ Absent$/ }).innerText());
  await reg.getByRole('button', { name: 'Mark all Present' }).click();
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Mark all Present' }).click();
  await page.waitForTimeout(200);
  log('5 after confirm absent pill:', await reg.locator('span', { hasText: /^\d+ Absent$/ }).innerText());
  await reg.getByRole('button', { name: 'Mark all Present' }).click();
  await page.waitForTimeout(200);
  log('5 second click (nobody absent) -> dialog count:', await page.locator('[role=alertdialog]').count());

  // 5b. row delete confirm
  await reg.locator('tbody tr').first().hover();
  await reg.getByRole('button', { name: 'Delete row 1', exact: true }).click();
  await page.waitForTimeout(200);
  log('5b row delete confirm:', await page.locator('[role=alertdialog]').innerText());
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Cancel' }).click();

  // 6. Reports
  await reg.getByRole('tab', { name: /Reports/ }).click();
  await page.waitForTimeout(200);
  log('6 reports header:', (await reg.locator('section[aria-label="Marks analytics"] h3').innerText()), '|', await reg.locator('section[aria-label="Attendance summary"] span').first().innerText());

  // 7. SMS
  await reg.getByRole('tab', { name: /SMS Queue/ }).click();
  await reg.getByRole('button', { name: 'Compose SMS' }).click();
  await reg.locator('#sms-name').fill('Ravi Kumar');
  await reg.locator('#sms-phone').fill('9876543210');
  await reg.locator('#sms-body').fill('Ravi was absent today & tomorrow?');
  await reg.getByRole('button', { name: 'Queue SMS' }).click();
  await page.waitForTimeout(200);
  const card = reg.locator('section[aria-label="SMS queue"] li').first();
  log('7 status:', await card.locator('span.rounded-full').first().innerText(), '| href:', await card.getByRole('link').getAttribute('href'));
  await card.getByRole('link', { name: 'Open in SMS app' }).click({ noWaitAfter: true });
  await page.waitForTimeout(400);
  log('7 after tap status:', await card.locator('span.rounded-full').first().innerText(), '| question:', await card.locator('[role=group]').innerText().catch(() => 'NONE'));
  log('7 tab badge:', await reg.getByRole('tab', { name: /SMS Queue/ }).innerText());
  await card.getByRole('button', { name: 'Not yet' }).click();
  await page.waitForTimeout(200);
  log('7 after Not yet:', await card.locator('span.rounded-full').first().innerText());
  await card.getByRole('link', { name: 'Open in SMS app' }).click({ noWaitAfter: true });
  await page.waitForTimeout(300);
  await card.getByRole('button', { name: 'Yes, sent' }).click();
  await page.waitForTimeout(200);
  log('7 after Yes, sent:', await card.locator('span.rounded-full').first().innerText(), '| question present:', await card.locator('[role=group]').count(), '| link text:', await card.getByRole('link').innerText());
  log('7 stored:', await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.smsQueue.v1')).map((m) => m.status).join(',')));
  // audit entries
  log('7 audit:', await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.audit.v1') || '[]').filter((e) => e.action.startsWith('sms')).map((e) => e.action + ': ' + e.summary).join(' || ')));
  await page.screenshot({ path: 'desktop-sms.png' });
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
