const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser);
  const page = await ctx.newPage();
  await page.addInitScript(() => { const o = Storage.prototype.setItem; const r = Storage.prototype.removeItem; window.__fail = []; Storage.prototype.setItem = function (k, v) { try { return o.call(this, k, v); } catch (e) { if (!k.startsWith('junk')) window.__fail.push(k + ':' + e.name); throw e; } }; Storage.prototype.removeItem = function (k) { if (!k.startsWith('junk')) window.__fail.push('REMOVE ' + k); return r.call(this, k); }; });
  await page.goto(URL); await page.waitForTimeout(1000);
  await login(page, 'Lakshmi', '1111');
  // measure a full-class commit
  await page.getByRole('button', { name: /Take attendance/ }).first().click();
  await page.getByRole('button', { name: /rest present|Mark the rest|everyone/i }).first().click().catch(() => console.log('no rest-present button'));
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(500);
  const a = await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.audit.v1')));
  console.log('audit event size for 40-student commit (bytes):', JSON.stringify(a[0]).length, a[0].summary);
  console.log('total localStorage chars now:', await page.evaluate(() => Object.keys(localStorage).reduce((n, k) => n + k.length + localStorage.getItem(k).length, 0)));
  // fill storage (audit emptied first so its self-trimming cannot free space)
  await page.evaluate(() => localStorage.removeItem('shikshaflow.audit.v1')); await page.reload(); await page.waitForTimeout(800);
  const filled = await page.evaluate(() => { let i = 0; const chunk = 'x'.repeat(100000); try { for (;; i++) localStorage.setItem('junk' + i, chunk); } catch (e) { } let n = 0; for (const size of [10000, 1000, 100, 10, 1]) { const s = 'x'.repeat(size); try { for (;; n++) localStorage.setItem('junks' + n, s); } catch (e) { n++; } } return [i, n]; });
  console.log('filled with', filled);
  const toasts = [];
  page.on('console', () => {});
  // now mark Ravi absent (change) and save twice
  for (const [name, st] of [['Ravi Kumar', 'absent'], ['Sita Devi', 'absent'], ['Ravi Kumar', 'present']]) {
    await page.getByRole('button', { name: /View or change|Take attendance|Continue|Finish/ }).first().click();
    await page.getByRole('group', { name: new RegExp(`^${name}`) }).getByRole('button', { name: `Mark ${st}` }).click();
    await page.getByRole('button', { name: 'Review changes' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(400);
    toasts.push((await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ')); await page.waitForTimeout(300); toasts.push((await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' / '));
  }
  console.log('failed/removed writes:', JSON.stringify(await page.evaluate(() => window.__fail)));
  console.log('junk keys still present:', await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('junk')).length));
  console.log('toasts seen:', JSON.stringify(toasts));
  const wb = await ls(page, 'shikshaflow.class.6A.v1');
  const hist = await ls(page, 'shikshaflow.attHistory.6A.v1'); const td = Object.keys(hist).sort().pop(); console.log('stored history', td, 'Ravi', hist[td]['Ravi Kumar'], 'Sita', hist[td]['Sita Devi']);
  console.log('stored Ravi/Sita status:', wb.sheets[0].rows[0].Status, wb.sheets[0].rows[2].Status);
  const a2 = await page.evaluate(() => JSON.parse(localStorage.getItem('shikshaflow.audit.v1')));
  console.log('audit length after quota (was', a.length, '):', a2?.length ?? 'audit key missing (in-memory only)');
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('junk')).forEach((k) => localStorage.removeItem(k)));
  await page.reload(); await page.waitForTimeout(800);
  const wb2 = await ls(page, 'shikshaflow.class.6A.v1');
  console.log('after reload Ravi/Sita status in storage:', wb2.sheets[0].rows[0].Status, wb2.sheets[0].rows[2].Status);
  await browser.close();
})();
