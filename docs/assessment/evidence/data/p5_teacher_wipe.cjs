const { chromium, URL, newCtx, login, lsDump, ls } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser);
  const page = await ctx.newPage();
  await page.goto(URL); await page.waitForTimeout(1000);
  await login(page, 'Ramesh', '2222');  // teacher, class 3B only
  console.log('class on screen:', (await page.locator('body').innerText()).match(/Class \w+ ·/)?.[0]);
  await page.getByText('Parent messages', { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Clear Register' }).first().click();
  await page.waitForTimeout(200);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear Register' }).click();
  await page.waitForTimeout(800);
  console.log('keys after teacher Ramesh cleared register:', JSON.stringify((await lsDump(page)).map((k) => k[0])));
  const a = await ls(page, 'shikshaflow.audit.v1');
  console.log('audit entry:', JSON.stringify(a.filter((e) => e.action === 'register_cleared').map((e) => [e.actor, e.role, e.summary])));
  console.log('screen:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 250));
  await browser.close();
})();
