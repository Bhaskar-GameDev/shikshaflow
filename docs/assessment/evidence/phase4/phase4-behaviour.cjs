const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:4199/';
const log = (...a) => console.log(...a);
const errors = [];
async function login(page, name, pin) {
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(700);
}
async function typeUpdate(page, text) {
  const box = page.getByPlaceholder(/./).first();
  if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Type instead' }).first().click();
  await page.getByPlaceholder(/./).first().fill(text);
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.waitForTimeout(900);
}
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text().slice(0, 200)); });
  await page.goto(URL);

  // 1. Lockout survives a reload.
  await page.getByRole('button', { name: /Ramesh/ }).first().click();
  for (let i = 0; i < 5; i++) { for (const d of '0000') await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(350); }
  log('1 after 5 wrong PINs:', (await page.locator('body').innerText()).match(/Too many[^\n]*|Locked[^\n]*/g));
  log('1 stored:', await page.evaluate(() => localStorage.getItem('shikshaflow.pinFailures.v1')));
  await page.reload();
  await page.getByRole('button', { name: /Ramesh/ }).first().click();
  for (const d of '2222') await page.getByRole('button', { name: d, exact: true }).click().catch(() => {});
  await page.waitForTimeout(500);
  log('1 after reload, right PIN while locked -> still on login:', await page.getByRole('button', { name: '1', exact: true }).count() > 0, (await page.locator('body').innerText()).match(/Too many[^\n]*|Locked[^\n]*/g));
  await page.evaluate(() => localStorage.removeItem('shikshaflow.pinFailures.v1'));
  await page.reload();

  // 2. Devanagari typed command.
  await login(page, 'Lakshmi', '1111');
  await typeUpdate(page, 'रवि कुमार और सीता अब्सेंट हैं');
  let body = await page.locator('body').innerText();
  log('2 Devanagari review mentions:', ['Ravi Kumar', 'Sita Devi', 'Absent'].map((w) => `${w}=${body.includes(w)}`).join(' '));

  // 3. "Sita nahi, Pooja" swaps inside the pending preview.
  await typeUpdate(page, 'Sita nahi, Pooja');
  body = await page.locator('body').innerText();
  const absentLine = body.split('\n').filter((l) => /absent/i.test(l)).slice(0, 6);
  log('3 after swap: Sita Devi in review =', /Sita Devi/.test(body), '| Pooja in review =', /Pooja/.test(body));
  log('3 lines:', JSON.stringify(absentLine).slice(0, 400));

  // 4. A dictated "confirm" (the whole word lands in one input event) saves without pressing a button.
  const box = page.getByPlaceholder(/./).first();
  if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Type instead' }).first().click();
  await page.getByPlaceholder(/./).first().fill('confirm');
  await page.waitForTimeout(2600);
  body = await page.locator('body').innerText();
  log('4 dictated confirm -> saved:', /Saved on this phone|Saved/.test(body), '| last saved section:', await page.locator('section[aria-label="Last saved"]').count());

  // 5. The offline test switch is not kept across a reload.
  await page.getByText('Demo and troubleshooting').click();
  await page.getByRole('button', { name: /Try it offline/ }).click();
  log('5 chip now:', await page.getByRole('button', { name: /Offline for this test/ }).count());
  await page.reload();
  await page.waitForTimeout(600);
  log('5 saved settings online after reload:', await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.settings.v1') || '{}').online), '| app back online chip:', await (async () => { await page.getByText('Demo and troubleshooting').click().catch(() => {}); return page.getByRole('button', { name: /Try it offline/ }).count(); })());
  await ctx.close();

  // 6. Import with unusual column titles (headteacher, desktop).
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  p2.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text().slice(0, 200)); });
  await p2.goto(URL);
  await login(p2, 'Rao Sir', '9999');
  await p2.keyboard.press('Escape');
  await p2.getByRole('button', { name: 'Menu' }).click();
  await p2.waitForTimeout(300);
  await p2.locator('input[type=file]').first().setInputFiles(process.argv[2]);
  await p2.waitForTimeout(1500);
  const dlg = p2.locator('[role=dialog][aria-labelledby="import-title"]');
  const text = await dlg.innerText();
  log('6 dialog:', text.replace(/\n+/g, ' | ').slice(0, 1100));
  await p2.screenshot({ path: 'import.png' });
  log('6 selects:', await dlg.locator('select').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label') || e.id}=${e.value}`)));
  log('6 focus inside dialog:', await p2.evaluate(() => !!document.activeElement?.closest('[aria-labelledby="import-title"]')), '| focused:', await p2.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 20)));
  let out = 0;
  for (let i = 0; i < 25; i++) { await p2.keyboard.press('Tab'); if (!(await p2.evaluate(() => !!document.activeElement?.closest('[aria-labelledby="import-title"]')))) out++; }
  log('6 Tab presses that left the dialog:', out);
  const inputs = dlg.locator('input[type=text], input:not([type])');
  if (await inputs.count()) await inputs.first().fill('7C');
  const btn = dlg.getByRole('button').last();
  log('6 confirm button:', await btn.innerText(), 'disabled=', await btn.isDisabled());
  await btn.click();
  await p2.waitForTimeout(1500);
  const wb = await p2.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('shikshaflow.class.7C')); return k ? JSON.parse(localStorage.getItem(k)).sheets.map((s) => [s.name, s.columns, s.rows.slice(0, 2)]) : null; });
  log('6 saved class 7C:', JSON.stringify(wb).slice(0, 900));
  await ctx2.close();
  await browser.close();
  log('errors:', errors.length ? errors : 'none');
})().catch((e) => { console.log('SCRIPT FAILED', e.message.slice(0, 600)); process.exit(1); });
