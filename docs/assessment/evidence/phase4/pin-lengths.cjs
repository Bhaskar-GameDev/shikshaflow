// 4- and 6-digit PINs on the login keypad: phone-only mode (4198) and school-server mode (4199).
const { chromium } = require('playwright');
const log = (...a) => console.log(...a);
const type = async (page, digits) => { for (const d of digits) await page.getByRole('button', { name: d, exact: true }).click(); };
const loggedIn = async (page) => { await page.waitForTimeout(1200); return page.getByRole('button', { name: 'Menu' }).isVisible().catch(() => false); };
const hint = (page) => page.locator('section[aria-label^="Enter PIN"] p').nth(1).innerText();
const okVisible = (page) => page.getByRole('button', { name: 'OK', exact: true }).isVisible().catch(() => false);
const addTeacher = async (page, name, pin) => {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Staff and PINs' }).click();
  const dlg = page.locator('[role=dialog][aria-label="Staff and PINs"]');
  await dlg.getByRole('button', { name: /Add teacher/ }).first().click();
  await dlg.getByPlaceholder("e.g. Sunita Ma'am").fill(name);
  await dlg.getByRole('checkbox').first().check().catch(async () => { await dlg.getByRole('button', { name: /6A/ }).first().click(); });
  const pinBox = dlg.locator('input[type=password]');
  await pinBox.fill('12345');
  await dlg.getByRole('button', { name: 'Add teacher' }).last().click();
  await page.waitForTimeout(400);
  log('   5 digits refused:', (await dlg.getByRole('alert').innerText().catch(() => '(no message)')).slice(0, 80));
  await pinBox.fill(pin);
  await dlg.getByRole('button', { name: 'Add teacher' }).last().click();
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
};
const logout = async (page) => {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Log out/ }).click();
  await page.waitForTimeout(500);
};
(async () => {
  const browser = await chromium.launch();
  for (const [mode, url] of [['PHONE-ONLY', 'http://localhost:4198/'], ['SCHOOL SERVER', 'http://localhost:4199/']]) {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    page.on('pageerror', (e) => log('PAGEERROR', e.message));
    await page.goto(url, { waitUntil: 'networkidle' });
    log(mode, '|', (await page.locator('p.rounded-full').first().innerText()));
    if (mode === 'PHONE-ONLY') log('   note:', (await page.locator('p.text-xs').first().innerText()).slice(0, 90));
    // Existing 4-digit profile.
    await page.getByRole('button', { name: /Rao Sir/ }).first().click();
    log(' 1 Rao Sir:', JSON.stringify(await hint(page)), '| OK button shown:', await okVisible(page));
    await type(page, '9999');
    if (await okVisible(page)) await page.getByRole('button', { name: 'OK', exact: true }).click();
    log('   logged in with 4 digits:', await loggedIn(page));
    // New teacher with a 6-digit PIN.
    await addTeacher(page, "Sunita Ma'am", '482913');
    await logout(page);
    await page.getByRole('button', { name: /Rao Sir/ }).first().click();
    log(' 2 Rao Sir again:', JSON.stringify(await hint(page)), '| OK button shown:', await okVisible(page));
    await page.getByRole('button', { name: /Back/ }).click();
    await page.getByRole('button', { name: /Sunita/ }).first().click();
    log(' 3 Sunita:', JSON.stringify(await hint(page)), '| OK button shown:', await okVisible(page));
    await type(page, '4829');
    await page.waitForTimeout(700);
    log('   after 4 of her 6 digits: still on keypad', await page.locator('section[aria-label^="Enter PIN"]').isVisible(), '| no error', !(await page.getByText(/Wrong PIN/).isVisible().catch(() => false)));
    await type(page, '13');
    log('   logged in after the 6th digit:', await loggedIn(page));
    await logout(page);
    await page.getByRole('button', { name: /Sunita/ }).first().click();
    log(' 4 Sunita next time:', JSON.stringify(await hint(page)), '| OK button shown:', await okVisible(page));
    await type(page, '111111');
    await page.waitForTimeout(1200);
    log('   wrong PIN:', (await page.locator('section[aria-label^="Enter PIN"] [role=alert]').innerText()).slice(0, 60), '| then:', JSON.stringify(await hint(page)));
    await page.screenshot({ path: `pin-${mode === 'PHONE-ONLY' ? 'local' : 'server'}.png` });
    await page.context().close();
  }
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1); });
