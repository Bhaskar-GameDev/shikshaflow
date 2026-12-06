const { chromium, URL, newCtx, login, lsDump, ls } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser, { timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  const reqs = []; page.on('request', (r) => { if (!r.url().startsWith('http://localhost:4176')) reqs.push(r.method() + ' ' + r.url()); });
  await page.goto(URL); await page.waitForTimeout(1500);
  console.log('keys after first load', JSON.stringify(await lsDump(page)));
  await page.screenshot({ path: 'shot_login.png' });
  await login(page, "Lakshmi", '1111');
  await page.screenshot({ path: 'shot_home.png' });
  console.log('session', await page.evaluate(() => sessionStorage.getItem('shikshaflow.session.v1')));
  console.log('body text', (await page.locator('body').innerText()).slice(0, 600).replace(/\n+/g, ' | '));
  console.log('users', JSON.stringify(await ls(page, 'shikshaflow.users.v1')));
  console.log('audit', JSON.stringify((await ls(page, 'shikshaflow.audit.v1')).map((e) => [e.at, e.actor, e.role, e.action, e.summary])));
  console.log('external requests', JSON.stringify(reqs));
  await browser.close();
})();
