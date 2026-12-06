const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser, { timezoneId: 'America/Los_Angeles' }); // no repair at seed time in this TZ today
  const page = await ctx.newPage();
  await page.goto(URL); await page.waitForTimeout(1200);
  await login(page, 'Rao Sir', '9999');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  const before = await ls(page, 'shikshaflow.attHistory.6A.v1');
  console.log('6A days before rename:', Object.keys(before).length, Object.keys(before).sort().join(','));
  // two genuine consecutive all-present days (common in a small class) - identical snapshots
  const identical = Object.keys(before).sort().slice(-3).map((d) => [d, JSON.stringify(before[d])]);
  console.log('consecutive identical pairs already in demo data:', identical.filter((x, i, a) => i > 0 && x[1] === a[i - 1][1]).map((x) => x[0]));
  await page.evaluate(() => { const k = 'shikshaflow.attHistory.6A.v1'; const h = JSON.parse(localStorage.getItem(k)); const day = Object.fromEntries(Object.keys(h['2026-11-24']).map((n) => [n, 'Present'])); h['2026-11-20'] = day; h['2026-11-21'] = { ...day }; localStorage.setItem(k, JSON.stringify(h)); });
  console.log('injected 2 genuine all-present days 2026-11-20, 2026-11-21 (identical, as any full-attendance pair would be)');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByText('Classes and students').click(); await page.waitForTimeout(300);
  await page.getByRole('tab', { name: /Classes/ }).click().catch(async () => page.getByRole('button', { name: /^Classes$/ }).click());
  await page.waitForTimeout(300);
  await page.locator('[title="Rename class"]').first().click();
  const input = page.locator('input:focus'); await input.fill('6X'); await input.press('Enter'); await page.waitForTimeout(500);
  console.log('classList', JSON.stringify((await ls(page, 'shikshaflow.classList.v1')).map((c) => c.label)));
  const mid = await ls(page, 'shikshaflow.attHistory.6X.v1');
  console.log('6X days right after rename:', Object.keys(mid).length);
  console.log('Lakshmi classes now:', JSON.stringify((await ls(page, 'shikshaflow.users.v1')).find((u) => u.id === 'u-lakshmi').classes));
  await page.reload(); await page.waitForTimeout(1000);
  const after = await ls(page, 'shikshaflow.attHistory.6X.v1');
  console.log('6X days after reload:', Object.keys(after).length, 'removed:', Object.keys(mid).filter((d) => !(d in after)));
  const a = await ls(page, 'shikshaflow.audit.v1');
  console.log('audit:', JSON.stringify(a.filter((e) => e.action === 'settings' || e.action === 'class_rename').map((e) => [e.actor, e.classLabel, e.summary])));
  console.log('dayRepair flags:', await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('dayRepair'))));
  await browser.close();
})();
