const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser, { timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-07T23:57:00+05:30') }); // Monday night
  await page.goto(URL); await page.waitForTimeout(1500);
  await login(page, 'Lakshmi', '1111');
  console.log('header before:', (await page.locator('body').innerText()).match(/Class 6A · [^\n]+/)?.[0]);
  await page.getByRole('button', { name: /Take attendance/ }).first().click();
  await page.getByRole('group', { name: /^Ravi Kumar/ }).getByRole('button', { name: 'Mark absent' }).click();
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(500);
  // second student tapped but NOT saved at midnight
  await page.getByRole('button', { name: /View or change|Finish|Continue|Take attendance/ }).first().click();
  await page.getByRole('group', { name: /^Sita Devi/ }).getByRole('button', { name: 'Mark absent' }).click();
  await page.clock.runFor(5 * 60 * 1000); await page.waitForTimeout(500);
  console.log('after midnight with unsaved draft, screen:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 160));
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(500);
  let h = await ls(page, 'shikshaflow.attHistory.6A.v1');
  console.log('history 12-07 absent:', JSON.stringify(Object.entries(h['2026-12-07'] ?? {}).filter(([, v]) => v === 'Absent').map(([k]) => k)), ' 12-08:', JSON.stringify(h['2026-12-08'] ?? null));
  await page.clock.runFor(2 * 60 * 1000); await page.waitForTimeout(500);
  await page.clock.runFor(60 * 60 * 1000); await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Home' }).first().click().catch(() => {}); await page.waitForTimeout(300);
  console.log('1h later, home screen:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 200), '| browser now:', await page.evaluate(() => new Date().toString().slice(0, 24)));
  console.log('2 min later, header:', (await page.locator('body').innerText()).match(/(Today|Monday|Tue|Mon)[^\n]*\n[^\n]+/)?.[0]?.replace('\n', ' | '));
  const wb = await ls(page, 'shikshaflow.class.6A.v1');
  console.log('register Ravi/Sita status shown for new day:', wb.sheets[0].rows[0].Status || '(blank)', wb.sheets[0].rows[2].Status || '(blank)');
  const undo = await ls(page, 'shikshaflow.undoStack.v1');
  console.log('undo stack dates:', JSON.stringify(undo.map((u) => u.date)));
  await page.keyboard.press('Control+z'); await page.waitForTimeout(300);
  console.log('ctrl+z toast:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ').slice(0, 200));
  await browser.close();
})();
