const { chromium, URL, newCtx, login, ls, lsDump } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(URL); await page.waitForTimeout(1200);
  // corrupt the active class workbook (e.g. a half-written value)
  await page.evaluate(() => { const v = localStorage.getItem('shikshaflow.class.6A.v1'); localStorage.setItem('shikshaflow.class.6A.v1', v.slice(0, v.length / 2)); });
  await page.reload(); await page.waitForTimeout(1000);
  await login(page, 'Lakshmi', '1111');
  console.log('screen with corrupt 6A:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 220));
  console.log('6A key now:', (await page.evaluate(() => localStorage.getItem('shikshaflow.class.6A.v1'))).slice(0, 80));
  console.log('legacy workbook key label:', (await ls(page, 'shikshaflow.workbook.v1')).classLabel, 'rows', (await ls(page, 'shikshaflow.workbook.v1')).sheets[0].rows.length);
  // corrupt history + users
  await page.evaluate(() => { localStorage.setItem('shikshaflow.users.v1', '[{"id":1}]'); });
  await page.evaluate(() => sessionStorage.clear()); await page.reload(); await page.waitForTimeout(1500);
  console.log('corrupt users -> login screen:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 200));
  console.log('users after:', JSON.stringify((await ls(page, 'shikshaflow.users.v1')).map((u) => u.name)));
  console.log('page errors:', JSON.stringify(errs));
  await browser.close();
})();
